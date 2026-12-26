#!/usr/bin/env python3
"""Validate and analyze detector disagreement records.

This script never contacts a detector and never creates results. It reads
records that a person collected under the protocol in README.md.
"""

from __future__ import annotations

import argparse
import csv
import json
import re
import sys
from collections import Counter
from collections.abc import Sequence
from datetime import datetime, timedelta
from itertools import combinations
from pathlib import Path
from typing import Any

SCHEMA_PATH = Path(__file__).resolve().with_name("protocol.schema.json")
DETECTORS = ("pangram", "gptzero", "copyleaks", "originality")
ID_PREFIXES = ("human", "llm", "edited")
GENRES = ("academic", "news", "essay", "technical")  # Five IDs each, in order.
CLASSES = ("human", "ai", "mixed")
MAX_WINDOW = timedelta(days=7)

# Locked mapping from detector wording to analysis classes. Labels are compared
# in lower case, with spaces, hyphens and underscores treated as equal.
LABEL_MAP = {
    "human": "human",
    "human only": "human",
    "human written": "human",
    "human text": "human",
    "original": "human",
    "likely original": "human",
    "ai": "ai",
    "ai only": "ai",
    "ai generated": "ai",
    "ai content detected": "ai",
    "likely ai": "ai",
    "mixed": "mixed",
    "ai assisted": "mixed",
}

Record = dict[str, Any]


class ProtocolError(Exception):
    """The input cannot be read or does not follow the protocol."""


# --------------------------------------------------------------------------
# Loading
# --------------------------------------------------------------------------


def _reject_constant(value: str) -> None:
    raise ValueError(f"{value} is not valid JSON")


def read_text(path: Path) -> str:
    try:
        return path.read_text(encoding="utf-8")
    except (OSError, UnicodeDecodeError) as error:
        raise ProtocolError(f"cannot read {path}: {error}") from error


def load_json(path: Path) -> Any:
    try:
        return json.loads(read_text(path), parse_constant=_reject_constant)
    except ValueError as error:
        raise ProtocolError(f"{path}: {error}") from error


def load_records(path: Path) -> list[tuple[int, Any]]:
    """Return (line number, value) pairs, skipping blank lines."""
    records: list[tuple[int, Any]] = []
    for number, line in enumerate(read_text(path).split("\n"), start=1):
        if not line.strip():
            continue
        try:
            value = json.loads(line, parse_constant=_reject_constant)
        except ValueError as error:
            raise ProtocolError(f"line {number}: {error}") from error
        records.append((number, value))
    if not records:
        raise ProtocolError(f"{path} contains no records")
    return records


def normalize_label(label: str) -> str:
    return " ".join(re.split(r"[\s_-]+", label.strip().lower()))


def load_label_map(path: Path | None) -> dict[str, str]:
    labels = dict(LABEL_MAP)
    if path is None:
        return labels
    extra = load_json(path)
    if not isinstance(extra, dict):
        raise ProtocolError("the label map must be a JSON object")
    for label, target in extra.items():
        if target not in CLASSES:
            raise ProtocolError(
                f"label {label!r} must map to one of {', '.join(CLASSES)}"
            )
        key = normalize_label(label)
        if labels.get(key, target) != target:
            raise ProtocolError(f"label {label!r} conflicts with the locked map")
        labels[key] = target
    return labels


# --------------------------------------------------------------------------
# Validation
# --------------------------------------------------------------------------


def _has_type(value: Any, name: str) -> bool:
    if name == "null":
        return value is None
    if name == "string":
        return isinstance(value, str)
    if isinstance(value, bool):
        return False
    if name == "integer":
        return isinstance(value, int)
    if name == "number":
        return isinstance(value, (int, float))
    raise ProtocolError(f"the schema uses an unsupported type: {name}")


def check_value(value: Any, rules: dict[str, Any]) -> list[str]:
    """Check the JSON Schema keywords used by protocol.schema.json."""
    if "type" in rules:
        types = rules["type"]
        types = [types] if isinstance(types, str) else types
        if not any(_has_type(value, name) for name in types):
            return [f"must be of type {' or '.join(types)}"]

    problems: list[str] = []
    if "const" in rules and value != rules["const"]:
        problems.append(f"must be {rules['const']!r}")
    if "enum" in rules and value not in rules["enum"]:
        problems.append(f"must be one of {', '.join(map(str, rules['enum']))}")
    if isinstance(value, str):
        # Every pattern in the schema is anchored at both ends.
        if "pattern" in rules and not re.fullmatch(rules["pattern"], value):
            problems.append(f"must match {rules['pattern']}")
        if len(value) < rules.get("minLength", 0):
            problems.append("is too short")
        if "maxLength" in rules and len(value) > rules["maxLength"]:
            problems.append("is too long")
    elif isinstance(value, (int, float)):
        if "minimum" in rules and value < rules["minimum"]:
            problems.append(f"must be at least {rules['minimum']}")
        if "maximum" in rules and value > rules["maximum"]:
            problems.append(f"must be at most {rules['maximum']}")
    return problems


def parse_time(value: str) -> datetime:
    return datetime.fromisoformat(value.replace("Z", "+00:00"))


def expected_genre(text_id: str) -> str:
    return GENRES[(int(text_id.rsplit("-", 1)[1]) - 1) // 5]


def validate_record(
    record: Any, schema: dict[str, Any], labels: dict[str, str]
) -> list[str]:
    if not isinstance(record, dict):
        return ["the record must be a JSON object"]

    properties = schema["properties"]
    problems = [
        f"{name}: is required" for name in schema["required"] if name not in record
    ]
    problems += [
        f"{name}: is not a known field" for name in record if name not in properties
    ]
    for name, rules in properties.items():
        if name in record:
            problems += [f"{name}: {p}" for p in check_value(record[name], rules)]
    if problems:
        return problems

    for rule in schema.get("allOf", []):
        conditions = rule["if"]["properties"]
        if any(check_value(record[name], r) for name, r in conditions.items()):
            continue
        for name, rules in rule["then"]["properties"].items():
            problems += [f"{name}: {p}" for p in check_value(record[name], rules)]

    try:
        parse_time(record["checked_at"])
    except ValueError:
        problems.append("checked_at: is not a real date and time")

    genre = expected_genre(record["id"])
    if record["genre"] != genre:
        problems.append(f"genre: must be {genre!r} for {record['id']}")
    if normalize_label(record["raw_label"]) not in labels:
        problems.append(
            f"raw_label: {record['raw_label']!r} is not in the label map; "
            "log an amendment and use --label-map"
        )
    return problems


def validate_dataset(
    records: list[tuple[int, Any]],
    schema: dict[str, Any],
    labels: dict[str, str],
    allow_incomplete: bool,
) -> list[str]:
    problems = [
        f"line {number}: {problem}"
        for number, record in records
        for problem in validate_record(record, schema, labels)
    ]
    if problems:
        return problems

    runs: dict[tuple[str, str], int] = {}
    screenshots: dict[str, int] = {}
    texts: dict[str, tuple[int, int, str]] = {}
    for number, record in records:
        run = (record["id"], record["detector"])
        if run in runs:
            problems.append(
                f"line {number}: {run[0]} with {run[1]} repeats line {runs[run]}"
            )
        runs.setdefault(run, number)

        screenshot = record["screenshot_sha256"]
        if screenshot in screenshots:
            problems.append(
                f"line {number}: screenshot_sha256 repeats line "
                f"{screenshots[screenshot]}"
            )
        screenshots.setdefault(screenshot, number)

        first, words, license_name = texts.setdefault(
            record["id"], (number, record["word_count"], record["source_license"])
        )
        if (words, license_name) != (record["word_count"], record["source_license"]):
            problems.append(
                f"line {number}: word_count or source_license for "
                f"{record['id']} differs from line {first}"
            )

    times = [parse_time(record["checked_at"]) for _, record in records]
    if max(times) - min(times) > MAX_WINDOW:
        problems.append("all runs must fall within seven days")

    missing = expected_runs() - runs.keys()
    if missing and not allow_incomplete:
        sample = ", ".join(f"{t} with {d}" for t, d in sorted(missing)[:3])
        problems.append(f"{len(missing)} of 240 runs are missing, such as {sample}")
    return problems


def expected_runs() -> set[tuple[str, str]]:
    return {
        (f"{prefix}-{number:02d}", detector)
        for prefix in ID_PREFIXES
        for number in range(1, 21)
        for detector in DETECTORS
    }


# --------------------------------------------------------------------------
# Analysis
# --------------------------------------------------------------------------


def cohens_kappa(first: Sequence[str], second: Sequence[str]) -> float | None:
    """Return Cohen's kappa for two raters, or None when it is undefined.

    Kappa is undefined without items, or when both raters give every item the
    same single label, because chance agreement is then 1.
    """
    if len(first) != len(second):
        raise ValueError("both raters must label the same items")
    total = len(first)
    if total == 0:
        return None
    first_counts, second_counts = Counter(first), Counter(second)
    matches = sum(a == b for a, b in zip(first, second))
    # Integer arithmetic keeps the undefined case exact.
    chance = sum(first_counts[label] * second_counts[label] for label in first_counts)
    if chance == total * total:
        return None
    return (matches * total - chance) / (total * total - chance)


def analyze(records: list[Record], labels: dict[str, str]) -> dict[str, Any]:
    by_detector: dict[str, dict[str, str]] = {name: {} for name in DETECTORS}
    counts: dict[str, dict[str, Counter[str]]] = {name: {} for name in DETECTORS}
    for record in records:
        detector = record["detector"]
        label = labels[normalize_label(record["raw_label"])]
        by_detector[detector][record["id"]] = label
        counts[detector].setdefault(record["category"], Counter())[label] += 1

    pairs: list[dict[str, Any]] = []
    matrix: dict[str, dict[str, float | None]] = {
        name: {other: None for other in DETECTORS} for name in DETECTORS
    }
    for name in DETECTORS:
        if by_detector[name]:
            matrix[name][name] = 0.0

    for a, b in combinations(DETECTORS, 2):
        shared = sorted(by_detector[a].keys() & by_detector[b].keys())
        first = [by_detector[a][text_id] for text_id in shared]
        second = [by_detector[b][text_id] for text_id in shared]
        disagreements = sum(x != y for x, y in zip(first, second))
        rate = disagreements / len(shared) if shared else None
        matrix[a][b] = matrix[b][a] = rate
        pairs.append(
            {
                "detector_a": a,
                "detector_b": b,
                "texts": len(shared),
                "disagreements": disagreements,
                "disagreement_rate": rate,
                "cohens_kappa": cohens_kappa(first, second),
            }
        )

    checked = sorted(record["checked_at"] for record in records)
    expected = len(expected_runs())
    return {
        "complete": len(records) == expected,
        "runs": len(records),
        "expected_runs": expected,
        "first_checked_at": checked[0],
        "last_checked_at": checked[-1],
        "pairs": pairs,
        "disagreement_matrix": matrix,
        "label_counts": {
            detector: {
                category: {label: counter[label] for label in CLASSES}
                for category, counter in sorted(categories.items())
            }
            for detector, categories in counts.items()
        },
    }


def write_csv(path: Path, summary: dict[str, Any]) -> None:
    rows = [{**pair, "complete": summary["complete"]} for pair in summary["pairs"]]
    with path.open("w", encoding="utf-8", newline="") as handle:
        writer = csv.DictWriter(handle, fieldnames=list(rows[0]))
        writer.writeheader()
        writer.writerows(rows)


# --------------------------------------------------------------------------
# Self-test: SYNTHETIC UNIT-TEST FIXTURES ONLY, NEVER REAL DETECTOR RESULTS
# --------------------------------------------------------------------------


def _synthetic_record(**changes: Any) -> Record:
    record: Record = {
        "id": "llm-01",
        "category": "llm",
        "genre": "academic",
        "word_count": 450,
        "source_license": "LLM-generated",
        "detector": "pangram",
        "checked_at": "2027-01-18T12:00:00Z",
        "raw_label": "Mixed",
        "raw_score": None,
        "screenshot_sha256": "0" * 64,
        "notes": "SYNTHETIC UNIT TEST. Not a detector result.",
    }
    record.update(changes)
    return record


def self_test(schema: dict[str, Any]) -> list[str]:
    failures: list[str] = []

    def check(name: str, passed: bool) -> None:
        print(f"{'ok  ' if passed else 'FAIL'} {name}")
        if not passed:
            failures.append(name)

    def close(value: float | None, expected: float) -> bool:
        return value is not None and abs(value - expected) < 1e-12

    # 2x2 table 20/5/10/15: observed 0.7, chance 0.5, so kappa is 0.4.
    first = ["ai"] * 25 + ["human"] * 25
    second = ["ai"] * 20 + ["human"] * 5 + ["ai"] * 10 + ["human"] * 15
    check("kappa matches a hand-computed table", close(cohens_kappa(first, second), 0.4))
    check("kappa is symmetric", close(cohens_kappa(second, first), 0.4))
    check("perfect agreement gives 1", close(cohens_kappa(first, first), 1.0))
    check(
        "full disagreement gives -1",
        close(cohens_kappa(["ai", "human"], ["human", "ai"]), -1.0),
    )
    check("one constant label is undefined", cohens_kappa(["ai"] * 3, ["ai"] * 3) is None)
    check("no items is undefined", cohens_kappa([], []) is None)

    valid = _synthetic_record()
    check("a valid record passes", validate_record(valid, schema, LABEL_MAP) == [])
    invalid = {
        "an extra field": {"extra": 1},
        "a short text": {"word_count": 10},
        "a boolean score": {"raw_score": True},
        "an impossible date": {"checked_at": "2027-02-30T12:00:00Z"},
        "a category that does not match the ID": {"category": "human"},
        "a genre that does not match the ID": {"genre": "news"},
        "an unmapped label": {"raw_label": "Unlisted label"},
    }
    for name, changes in invalid.items():
        problems = validate_record(_synthetic_record(**changes), schema, LABEL_MAP)
        check(f"{name} fails", bool(problems))

    other = _synthetic_record(
        detector="gptzero", raw_label="AI_ONLY", screenshot_sha256="1" * 64
    )
    dataset = [(1, valid), (2, other)]
    check(
        "a partial dataset passes only when allowed",
        validate_dataset(dataset, schema, LABEL_MAP, True) == []
        and validate_dataset(dataset, schema, LABEL_MAP, False) != [],
    )
    check(
        "a repeated run fails",
        validate_dataset([(1, valid), (2, valid)], schema, LABEL_MAP, True) != [],
    )

    summary = analyze([valid, other], LABEL_MAP)
    matrix = summary["disagreement_matrix"]
    check(
        "the matrix records a disagreement in both directions",
        matrix["pangram"]["gptzero"] == matrix["gptzero"]["pangram"] == 1.0,
    )
    check("a partial analysis is marked incomplete", summary["complete"] is False)
    return failures


# --------------------------------------------------------------------------
# Command line
# --------------------------------------------------------------------------


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument(
        "--validate", type=Path, metavar="JSONL", help="check a dataset"
    )
    mode.add_argument(
        "--analyze", type=Path, metavar="JSONL", help="check and analyze a dataset"
    )
    mode.add_argument(
        "--self-test",
        action="store_true",
        help="test the math and validation on synthetic fixtures",
    )
    parser.add_argument(
        "--label-map", type=Path, metavar="JSON", help="extra labels from an amendment"
    )
    parser.add_argument(
        "--allow-incomplete", action="store_true", help="accept fewer than 240 runs"
    )
    parser.add_argument("--out-json", type=Path, metavar="FILE")
    parser.add_argument("--out-csv", type=Path, metavar="FILE")
    return parser


def run(args: argparse.Namespace) -> int:
    schema = load_json(SCHEMA_PATH)
    if args.self_test:
        print("SYNTHETIC UNIT TEST: these fixtures are not detector results.")
        failures = self_test(schema)
        print(f"{len(failures)} failed" if failures else "All self-tests passed.")
        return 1 if failures else 0

    labels = load_label_map(args.label_map)
    records = load_records(args.validate or args.analyze)
    problems = validate_dataset(records, schema, labels, args.allow_incomplete)
    if problems:
        for problem in problems:
            print(problem, file=sys.stderr)
        print(f"Invalid: {len(problems)} problem(s).", file=sys.stderr)
        return 1
    if args.validate:
        print(f"Valid: {len(records)} of {len(expected_runs())} runs.")
        return 0

    summary = analyze([record for _, record in records], labels)
    if not summary["complete"]:
        print(
            "Warning: incomplete dataset. Do not publish this as the result.",
            file=sys.stderr,
        )
    output = json.dumps(summary, indent=2) + "\n"
    if args.out_json:
        args.out_json.write_text(output, encoding="utf-8")
    if args.out_csv:
        write_csv(args.out_csv, summary)
    if not args.out_json and not args.out_csv:
        print(output, end="")
    return 0


def main() -> int:
    parser = build_parser()
    args = parser.parse_args()
    if (args.out_json or args.out_csv) and not args.analyze:
        parser.error("--out-json and --out-csv need --analyze")
    try:
        return run(args)
    except (ProtocolError, OSError) as error:
        print(f"error: {error}", file=sys.stderr)
        return 2


if __name__ == "__main__":
    sys.exit(main())
