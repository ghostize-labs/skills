#!/usr/bin/env python3
"""Lint prose for uniform rhythm, repetitive vocabulary and stock phrases.

Standard library only. Makes no network calls.
Exit codes: 0 = within --max-warnings, 1 = over the limit, 2 = input error.
"""

from __future__ import annotations

import argparse
import json
import re
import statistics
import sys
from pathlib import Path

# Editorial defaults, not validated classification cutoffs.
MIN_BURSTINESS_CV = 0.35
MIN_SENTENCES_FOR_CV = 5
TTR_WINDOW = 50
MIN_MOVING_TTR = 0.65
UNIFORM_RUN_LENGTH = 4
UNIFORM_RUN_SPREAD = 2

# Label -> regular expression. Spaces match any whitespace, including newlines.
CLICHES = {
    "delve into": r"delv(?:e|es|ed|ing) into",
    "rich tapestry": r"(?:rich|vibrant|intricate|complex) tapestry",
    "tapestry of": r"tapestry of",
    "testament to": r"(?:is|are|was|stands as|serves as) a testament to",
    "in today's world": r"in today['\u2019]s (?:\S+ )?(?:world|landscape|age|era|society)",
    "ever-evolving": r"ever-(?:evolving|changing)",
    "fast-paced world": r"fast-paced (?:world|environment)",
    "digital age": r"in the digital age",
    "it's important to note": r"it(?:['\u2019]s| is) important to (?:note|remember|recognize)",
    "it's worth noting": r"it(?:['\u2019]s| is) worth (?:noting|mentioning)",
    "in conclusion": r"in conclusion",
    "in summary": r"in summary",
    "at the end of the day": r"at the end of the day",
    "when it comes to": r"when it comes to",
    "plays a crucial role": r"play(?:s|ed|ing)? an? (?:crucial|vital|pivotal|key|significant) role",
    "game-changer": r"game[- ]chang(?:er|ers|ing)",
    "cutting-edge": r"cutting-edge",
    "seamless": r"seamless(?:ly)?",
    "unlock the potential": r"unlock(?:s|ed|ing)? (?:the|your|their|its) (?:full |true )?(?:potential|power|secrets?)",
    "unleash": r"unleash(?:es|ed|ing)?",
    "harness the power": r"harness(?:es|ed|ing)? the (?:power|potential)",
    "navigate the complexities": r"navigat(?:e|es|ed|ing) the (?:complexities|complex|intricacies|challenges|landscape)",
    "embark on a journey": r"embark(?:s|ed|ing)? (?:up)?on",
    "the realm of": r"the realm of",
    "a myriad of": r"a myriad of",
    "plethora": r"plethora",
    "multifaceted": r"multifaceted",
    "holistic approach": r"holistic (?:approach|view|understanding)",
    "paradigm shift": r"paradigm shift",
    "revolutionize": r"revolutioni[sz](?:e|es|ed|ing)",
    "transformative": r"transformative",
    "groundbreaking": r"groundbreaking",
    "foster a sense": r"foster(?:s|ed|ing)? an? (?:sense|culture|environment)",
    "underscores the importance": r"underscor(?:e|es|ed|ing) the (?:importance|need|significance)",
    "highlights the importance": r"highlight(?:s|ed|ing)? the (?:importance|need|significance) of",
    "shed light on": r"shed(?:s|ding)? light on",
    "pave the way": r"pav(?:e|es|ed|ing) the way",
    "push the boundaries": r"push(?:es|ed|ing)? the boundaries",
    "stand the test of time": r"(?:stand|stands|stood) the test of time",
    "look no further": r"look no further",
    "whether you're": r"whether you['\u2019]re an? ",
    "dive deep": r"(?:div(?:e|es|ing) deep|deep dive|let['\u2019]s dive in)",
    "not just X, but": r"not (?:just|only|merely) [^.!?\n]{1,60}?,? but(?: also)?",
    "more than just": r"(?:is|are) more than just",
    "nestled": r"nestled (?:in|among|between)",
    "bustling": r"bustling",
    "indelible mark": r"indelible mark",
    "treasure trove": r"treasure trove",
    "beacon of": r"beacon of",
    "elevate your": r"elevat(?:e|es|ing) your",
    "best practices and beyond": r"and beyond(?=[.!])",
}
CLICHE_PATTERNS = {
    label: re.compile(r"(?<!\w)(?:" + pattern.replace(" ", r"\s+") + r")(?!\w)", re.I)
    if not pattern.endswith(" ")
    else re.compile(r"(?<!\w)(?:" + pattern.strip().replace(" ", r"\s+") + r")(?!\w)", re.I)
    for label, pattern in CLICHES.items()
}

IGNORED_RE = re.compile(
    r"\A---\n.*?\n---(?=\n|\Z)"  # Front matter
    r"|^(?:```|~~~).*?^(?:```|~~~)[^\n]*$"  # Fenced code
    r"|`[^`\n]+`"  # Inline code
    r"|https?://[^\s<>)]+",
    re.DOTALL | re.MULTILINE,
)
WORD_RE = re.compile(r"[^\W_]+(?:['\u2019-][^\W_]+)*")
SKIP_LINE_RE = re.compile(r"\s*(?:#{1,6}\s|\||(?:[-*_]\s*){3,}$)")
LIST_ITEM_RE = re.compile(r"\s*(?:[-*+]|\d{1,3}[.)])\s+")
BOUNDARY_RE = re.compile(
    r"(?<=[.!?\u2026])[\"'\u201d\u2019)\]*_]*\s+(?=[\"'\u201c\u2018(\[*_]*[^\W_a-z])"
)
ABBREVIATIONS = {
    "mr.", "mrs.", "ms.", "dr.", "prof.", "sr.", "jr.", "st.", "vs.", "etc.",
    "e.g.", "i.e.", "al.", "fig.", "no.", "vol.", "pp.", "p.", "inc.", "ltd.",
    "u.s.", "u.k.", "approx.", "cf.",
}


def blank(match: re.Match[str]) -> str:
    """Replace a match with spaces, keeping line numbers correct."""
    return re.sub(r"[^\n]", " ", match.group(0))


def text_blocks(text: str) -> list[tuple[int, str]]:
    """Split text into (starting line, paragraph or list item) pairs."""
    blocks: list[tuple[int, str]] = []
    current: list[str] = []
    start = 1

    def flush() -> None:
        if current:
            blocks.append((start, "\n".join(current)))
            current.clear()

    for number, line in enumerate(text.split("\n"), start=1):
        if not line.strip() or SKIP_LINE_RE.match(line):
            flush()
            continue
        item = LIST_ITEM_RE.match(line)
        if item:
            flush()
            line = line[item.end():]
        if not current:
            start = number
        current.append(line)
    flush()
    return blocks


def is_abbreviation(fragment: str) -> bool:
    words = fragment.split()
    if not words:
        return False
    last = words[-1].lstrip("(\"'\u201c\u2018[")
    return last.lower() in ABBREVIATIONS or bool(re.fullmatch(r"[A-Z]\.", last))


def split_sentences(text: str) -> list[dict]:
    sentences: list[dict] = []
    for first_line, block in text_blocks(text):
        start = 0
        ends = [
            (m.start(), m.end())
            for m in BOUNDARY_RE.finditer(block)
        ] + [(len(block), len(block))]
        for punctuation_end, end in ends:
            if end != len(block) and is_abbreviation(block[start:punctuation_end]):
                continue
            sentence = block[start:end]
            words = len(WORD_RE.findall(sentence))
            if words:
                sentences.append(
                    {"line": first_line + block.count("\n", 0, start), "words": words}
                )
            start = end
    return sentences


def burstiness_cv(lengths: list[int]) -> float | None:
    if len(lengths) < 2:
        return None
    return statistics.pstdev(lengths) / statistics.mean(lengths)


def moving_ttr(words: list[str], window: int = TTR_WINDOW) -> float | None:
    """Average type-token ratio over every window of consecutive words."""
    if len(words) < window:
        return None
    ratios = [
        len(set(words[i:i + window])) / window
        for i in range(len(words) - window + 1)
    ]
    return statistics.mean(ratios)


def uniform_runs(sentences: list[dict]) -> list[dict]:
    runs = []
    start = 0
    while start < len(sentences):
        low = high = sentences[start]["words"]
        end = start + 1
        while end < len(sentences):
            words = sentences[end]["words"]
            if max(high, words) - min(low, words) > UNIFORM_RUN_SPREAD:
                break
            low, high = min(low, words), max(high, words)
            end += 1
        if end - start >= UNIFORM_RUN_LENGTH:
            runs.append(
                {
                    "line": sentences[start]["line"],
                    "lengths": [s["words"] for s in sentences[start:end]],
                }
            )
            start = end
        else:
            start += 1
    return runs


def find_cliches(text: str) -> list[dict]:
    hits = []
    for label, pattern in CLICHE_PATTERNS.items():
        for match in pattern.finditer(text):
            hits.append(
                {
                    "line": text.count("\n", 0, match.start()) + 1,
                    "phrase": label,
                    "match": " ".join(match.group(0).split()),
                }
            )
    return sorted(hits, key=lambda hit: (hit["line"], hit["phrase"]))


def lint(text: str) -> dict:
    text = text.replace("\r\n", "\n").replace("\r", "\n")
    prose = IGNORED_RE.sub(blank, text)
    sentences = split_sentences(prose)
    words = [
        word.lower()
        for _, block in text_blocks(prose)
        for word in WORD_RE.findall(block)
    ]
    cv = burstiness_cv([s["words"] for s in sentences])
    ttr = moving_ttr(words)
    runs = uniform_runs(sentences)
    cliches = find_cliches(prose)

    warnings: list[dict] = []
    if cv is not None and len(sentences) >= MIN_SENTENCES_FOR_CV and cv < MIN_BURSTINESS_CV:
        warnings.append(
            {
                "rule": "low-burstiness",
                "line": None,
                "message": f"sentence length CV is {cv:.2f} (below {MIN_BURSTINESS_CV})",
            }
        )
    if ttr is not None and ttr < MIN_MOVING_TTR:
        warnings.append(
            {
                "rule": "low-moving-ttr",
                "line": None,
                "message": f"{TTR_WINDOW}-word moving TTR is {ttr:.2f} (below {MIN_MOVING_TTR})",
            }
        )
    for run in runs:
        lengths = ", ".join(map(str, run["lengths"]))
        warnings.append(
            {
                "rule": "uniform-run",
                "line": run["line"],
                "message": f"{len(run['lengths'])} similar-length sentences in a row ({lengths} words)",
            }
        )
    for hit in cliches:
        warnings.append(
            {
                "rule": "stock-phrase",
                "line": hit["line"],
                "message": f'stock phrase: "{hit["match"]}"',
            }
        )

    return {
        "tool": "ghostize-lint",
        "metrics": {
            "words": len(words),
            "sentences": len(sentences),
            "burstiness_cv": None if cv is None else round(cv, 4),
            "moving_ttr_50": None if ttr is None else round(ttr, 4),
            "cliche_hits": len(cliches),
            "uniform_runs": len(runs),
        },
        "warnings": warnings,
    }


def render(report: dict) -> str:
    metrics = report["metrics"]

    def show(value: float | None) -> str:
        return "n/a (text too short)" if value is None else f"{value:.2f}"

    lines = [
        f"ghostize-lint: {report['status']} "
        f"({len(report['warnings'])} warnings, {report['max_warnings']} allowed)",
        f"  words: {metrics['words']}, sentences: {metrics['sentences']}",
        f"  burstiness CV: {show(metrics['burstiness_cv'])}",
        f"  50-word moving TTR: {show(metrics['moving_ttr_50'])}",
    ]
    for warning in report["warnings"]:
        where = f"line {warning['line']}" if warning["line"] else "document"
        lines.append(f"  {where}: {warning['message']} [{warning['rule']}]")
    return "\n".join(lines)


def non_negative(value: str) -> int:
    number = int(value)
    if number < 0:
        raise argparse.ArgumentTypeError("must be 0 or greater")
    return number


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="Lint prose for uniform rhythm, repetition and stock phrases."
    )
    parser.add_argument(
        "path", nargs="?", default="-", help="UTF-8 file, or - for standard input"
    )
    parser.add_argument("--json", action="store_true", help="print a JSON report")
    parser.add_argument(
        "--max-warnings",
        type=non_negative,
        default=0,
        metavar="N",
        help="warnings allowed before exiting with 1 (default: 0)",
    )
    args = parser.parse_args(argv)

    try:
        data = sys.stdin.buffer.read() if args.path == "-" else Path(args.path).read_bytes()
        text = data.decode("utf-8-sig")
    except (OSError, UnicodeDecodeError) as error:
        print(f"ghostize-lint: cannot read input: {error}", file=sys.stderr)
        return 2

    report = lint(text)
    passed = len(report["warnings"]) <= args.max_warnings
    report["max_warnings"] = args.max_warnings
    report["status"] = "PASS" if passed else "FAIL"
    print(json.dumps(report, indent=2) if args.json else render(report))
    return 0 if passed else 1


if __name__ == "__main__":
    sys.exit(main())
