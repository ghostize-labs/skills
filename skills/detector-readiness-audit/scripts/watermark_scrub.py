#!/usr/bin/env python3
"""Find and clean invisible Unicode characters.

Standard library only. Makes no network calls.
Exit codes: 0 = clean text or cleaning finished, 1 = characters found by
--check, 2 = input error.
"""

from __future__ import annotations

import argparse
import json
import re
import sys
import unicodedata
from collections import Counter
from pathlib import Path

REMOVE = {
    "\u200b": "ZERO WIDTH SPACE",
    "\u2060": "WORD JOINER",
    "\ufeff": "BYTE ORDER MARK",
    "\u00ad": "SOFT HYPHEN",
}
SPACES = {
    "\u202f": "NARROW NO-BREAK SPACE",
    "\u00a0": "NO-BREAK SPACE",
    "\u2002": "EN SPACE",
    "\u2003": "EM SPACE",
    "\u2004": "THREE-PER-EM SPACE",
    "\u2005": "FOUR-PER-EM SPACE",
    "\u2006": "SIX-PER-EM SPACE",
    "\u2007": "FIGURE SPACE",
    "\u2008": "PUNCTUATION SPACE",
    "\u2009": "THIN SPACE",
    "\u200a": "HAIR SPACE",
}
NO_BREAK = {"\u00a0", "\u202f"}
DIRECTION = {
    "\u200e": "LEFT-TO-RIGHT MARK",
    "\u200f": "RIGHT-TO-LEFT MARK",
    "\u202a": "LEFT-TO-RIGHT EMBEDDING",
    "\u202b": "RIGHT-TO-LEFT EMBEDDING",
    "\u202c": "POP DIRECTIONAL FORMATTING",
    "\u202d": "LEFT-TO-RIGHT OVERRIDE",
    "\u202e": "RIGHT-TO-LEFT OVERRIDE",
    "\u2066": "LEFT-TO-RIGHT ISOLATE",
    "\u2067": "RIGHT-TO-LEFT ISOLATE",
    "\u2068": "FIRST STRONG ISOLATE",
    "\u2069": "POP DIRECTIONAL ISOLATE",
}
EMBEDDING_OPENERS = set("\u202a\u202b\u202d\u202e")
ISOLATE_OPENERS = set("\u2066\u2067\u2068")
TAGS = {chr(code): "TAG CHARACTER" for code in range(0xE0000, 0xE0080)}
JOINERS = {
    "\u200d": "ZERO WIDTH JOINER",
    "\u200c": "ZERO WIDTH NON-JOINER",
}
NAMES = {**REMOVE, **SPACES, **JOINERS, **DIRECTION, **TAGS}
ZERO_WIDTH = REMOVE.keys() | JOINERS.keys()

# French sets a no-break space before these marks and after an opening guillemet.
FRENCH_BEFORE = set(";:!?%\u00bb\u20ac")
FRENCH_AFTER = "\u00ab"


# England, Scotland and Wales: the emoji flags that are spelled with tag characters.
FLAG_RE = re.compile(
    "\U0001f3f4(?:%s)\U000e007f"
    % "|".join(
        "".join(chr(0xE0000 + ord(letter)) for letter in code)
        for code in ("gbeng", "gbsct", "gbwls")
    )
)


def is_rtl(char: str) -> bool:
    return char != "" and unicodedata.bidirectional(char) in ("R", "AL")


def touches_rtl(text: str, index: int) -> bool:
    """Check the base character before a direction mark and the one after it."""
    before = index - 1
    while before > 0 and unicodedata.category(text[before]).startswith("M"):
        before -= 1
    return (before >= 0 and is_rtl(text[before])) or is_rtl(text[index + 1 : index + 2])


def meaningful_positions(text: str) -> set[int]:
    """Find direction marks next to right-to-left text, and tags in emoji flags."""
    keep: set[int] = set()
    for flag in FLAG_RE.finditer(text):
        keep.update(range(flag.start() + 1, flag.end()))

    embeddings: list[int] = []
    isolates: list[int] = []
    for index, char in enumerate(text):
        if char not in DIRECTION:
            continue
        if touches_rtl(text, index):
            keep.add(index)
        opener = None
        if char in EMBEDDING_OPENERS:
            embeddings.append(index)
        elif char in ISOLATE_OPENERS:
            isolates.append(index)
        elif char == "\u202c" and embeddings:
            opener = embeddings.pop()
        elif char == "\u2069" and isolates:
            opener = isolates.pop()
        # Removing half of a pair would change the direction of the text after it.
        if opener is not None and (opener in keep or index in keep):
            keep.update((opener, index))
    return keep


def neighbor(text: str, index: int, step: int) -> str:
    """Return the nearest character that is not zero-width, or an empty string."""
    index += step
    while 0 <= index < len(text):
        if text[index] not in ZERO_WIDTH:
            return text[index]
        index += step
    return ""


def is_ascii_alnum(char: str) -> bool:
    return char.isascii() and char.isalnum()


def replacement(text: str, index: int, locale: str, keep: set[int]) -> str | None:
    """Return the replacement for a tracked character, or None to keep it."""
    char = text[index]
    if char in REMOVE:
        return ""
    if char in DIRECTION or char in TAGS:
        return None if index in keep else ""

    previous = neighbor(text, index, -1)
    following = neighbor(text, index, 1)

    if char in JOINERS:
        # Joiners shape emoji and many scripts, but do nothing inside ASCII words.
        if is_ascii_alnum(previous) and is_ascii_alnum(following):
            return ""
        return None

    if locale == "fr" and char in NO_BREAK and (
        following in FRENCH_BEFORE
        or previous == FRENCH_AFTER
        or previous.isdigit()
    ):
        return None
    return " "


def scrub(text: str, locale: str = "en") -> dict:
    """Clean text and describe every tracked character."""
    language = locale.lower().replace("_", "-").split("-")[0]
    output: list[str] = []
    findings: list[dict] = []
    preserved: Counter[str] = Counter()
    line, column = 1, 1
    keep = meaningful_positions(text)

    for index, char in enumerate(text):
        if char in NAMES:
            new = replacement(text, index, language, keep)
            if new is None:
                preserved[char] += 1
                output.append(char)
            else:
                findings.append(
                    {
                        "codepoint": f"U+{ord(char):04X}",
                        "name": NAMES[char],
                        "line": line,
                        "column": column,
                        "action": "replace with space" if new else "remove",
                    }
                )
                output.append(new)
        else:
            output.append(char)

        if char == "\n":
            line, column = line + 1, 1
        else:
            column += 1

    return {
        "text": "".join(output),
        "findings": findings,
        "preserved": {
            f"U+{ord(char):04X}": count for char, count in sorted(preserved.items())
        },
    }


def read_input(path: str) -> str:
    # Bytes keep line endings and a leading byte order mark intact.
    data = sys.stdin.buffer.read() if path == "-" else Path(path).read_bytes()
    return data.decode("utf-8")


def render(findings: list[dict], preserved: dict[str, int]) -> str:
    if findings:
        lines = [f"watermark-scrub: found {len(findings)} character(s) to clean"]
    else:
        lines = ["watermark-scrub: no characters to clean"]
    lines.extend(
        f"  line {f['line']}, column {f['column']}: "
        f"{f['codepoint']} {f['name']} ({f['action']})"
        for f in findings
    )
    lines.extend(f"  kept {count} x {code}" for code, count in preserved.items())
    return "\n".join(lines)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="Find and clean invisible Unicode characters."
    )
    parser.add_argument(
        "path", nargs="?", default="-", help="UTF-8 file, or - for standard input"
    )
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument(
        "--check", action="store_true", help="report only; exit 1 if found (default)"
    )
    mode.add_argument(
        "--clean", action="store_true", help="write cleaned text to standard output"
    )
    parser.add_argument(
        "--locale", default="en", help="use fr to keep French no-break spaces"
    )
    parser.add_argument("--json", action="store_true", help="print a JSON report")
    args = parser.parse_args(argv)

    try:
        text = read_input(args.path)
    except (OSError, UnicodeDecodeError) as error:
        print(f"watermark-scrub: cannot read input: {error}", file=sys.stderr)
        return 2

    result = scrub(text, args.locale)
    findings = result["findings"]

    if args.json:
        report = {
            "tool": "watermark-scrub",
            "mode": "clean" if args.clean else "check",
            "locale": args.locale,
            "total": len(findings),
            "counts": dict(Counter(f["codepoint"] for f in findings)),
            "findings": findings,
            "preserved": result["preserved"],
        }
        if args.clean:
            report["text"] = result["text"]
        print(json.dumps(report, indent=2))
    elif args.clean:
        sys.stdout.buffer.write(result["text"].encode("utf-8"))
        sys.stdout.buffer.flush()
    else:
        print(render(findings, result["preserved"]))

    return 1 if findings and not args.clean else 0


if __name__ == "__main__":
    sys.exit(main())
