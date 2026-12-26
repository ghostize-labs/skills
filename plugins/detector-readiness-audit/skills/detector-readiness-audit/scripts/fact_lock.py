#!/usr/bin/env python3
"""Check that a rewrite preserved the facts in the original text.

Standard library only. Makes no network calls.
Exit codes: 0 = PASS, 1 = FAIL, 2 = input error.
"""

from __future__ import annotations

import argparse
import json
import re
import sys
from collections import Counter
from decimal import Decimal
from pathlib import Path
from typing import Callable

CATEGORIES = (
    "links",
    "quotes",
    "dates",
    "citations",
    "currencies",
    "percentages",
    "numbers",
)

# Consumed facts are masked so they are not counted again as plain numbers.
MASK = "\ufffc"

AMOUNT = r"(?:\d{1,3}(?:,\d{3})+(?!\d)(?:\.\d+)?|\d+(?:\.\d+)?)"
SIGN = r"(?P<sign>(?<![\w%)\]])[-\u2212])?"
DASH = r"[-\u2013\u2014]"

MULTIPLIERS = {
    "thousand": 10**3,
    "k": 10**3,
    "million": 10**6,
    "m": 10**6,
    "mn": 10**6,
    "billion": 10**9,
    "b": 10**9,
    "bn": 10**9,
    "trillion": 10**12,
    "tn": 10**12,
}
MAGNITUDE_WORD = r"[\s-]+(?P<word>(?i:thousand|million|billion|trillion))\b"
MONEY_MAGNITUDE = rf"(?:{MAGNITUDE_WORD}|(?P<letter>(?i:k|mn|m|bn|b|tn))\b)?"
NUMBER_MAGNITUDE = rf"(?:{MAGNITUDE_WORD}|(?P<letter>K|M|B|bn)\b)?"

# Links

URL_RE = re.compile(r"(?:https?://|www\.)[^\s<>\"\u201c\u201d]+", re.IGNORECASE)
DOI_RE = re.compile(r"(?:\bdoi:\s*)?\b10\.\d{4,9}/[^\s<>\"\u201c\u201d]+", re.IGNORECASE)
DOI_URL_RE = re.compile(r"https?://(?:dx\.)?doi\.org/(10\..+)", re.IGNORECASE)

# Quotes

QUOTE_RE = re.compile(
    r"\u201c([^\u201d]+)\u201d|\"([^\"\n]+)\"|\u00ab([^\u00bb]+)\u00bb"
)

# Dates

MONTH = (
    r"(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|June?|July?|"
    r"Aug(?:ust)?|Sept?(?:ember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)"
)
MONTH_NUMBERS = {
    name: index
    for index, name in enumerate(
        "jan feb mar apr may jun jul aug sep oct nov dec".split(), start=1
    )
}
ISO_DATE_RE = re.compile(r"\b(\d{4})-(\d{2})-(\d{2})\b")
SLASH_DATE_RE = re.compile(r"\b(\d{1,2})/(\d{1,2})/(\d{4}|\d{2})\b")
MONTH_DAY_RE = re.compile(
    rf"\b(?P<month>{MONTH})\.?\s+(?P<day>\d{{1,2}})(?:st|nd|rd|th)?"
    rf"(?:,?\s+(?P<year>\d{{4}}))?\b(?![.,]\d|\s?%)"
)
DAY_MONTH_RE = re.compile(
    rf"\b(?P<day>\d{{1,2}})(?:st|nd|rd|th)?\s+(?:of\s+)?(?P<month>{MONTH})\b\.?"
    rf"(?:,?\s+(?P<year>\d{{4}}))?(?!\d)"
)
MONTH_YEAR_RE = re.compile(rf"\b(?P<month>{MONTH})\.?,?\s+(?P<year>\d{{4}})\b")

# Citations

NAME = r"[A-Z\u00c0-\u00d6\u00d8-\u00de][^\W\d_]*(?:['\u2019-][^\W\d_]+)*"
PARTICLES = r"(?:(?:van|von|de|der|den|del|della|di|da|la|le|bin|al)\s+)*"
AUTHOR_SEPARATOR = r"(?:\s*,\s*(?:(?:&|and)\s+)?|\s+(?:&|and)\s+)"
ET_AL = r"(?:,?\s+et\s+al\.?)?"
PAGES = r"pp?\.\s*\d+(?:\s*[-\u2013]\s*\d+)?"
YEAR = r"(?:(?:1[5-9]|20)\d{2}[a-z]?|n\.d\.)"

NARRATIVE_RE = re.compile(
    rf"(?<!\w)({NAME}(?:{AUTHOR_SEPARATOR}{PARTICLES}{NAME})*{ET_AL})"
    rf"\s+\(({YEAR})(?:,\s*({PAGES}))?\)"
)
PARENTHESES_RE = re.compile(r"\(([^()]{1,300})\)")
# Covers APA "(Smith, 2020, p. 4)", author-date "(Smith 2020)" and MLA "(Smith 42)".
SEGMENT_RE = re.compile(
    rf"(?:(?:[Ss]ee(?:\s+also)?|[Cc]f\.|e\.g\.,?)\s+)?"
    rf"({PARTICLES}{NAME}(?:(?:{AUTHOR_SEPARATOR}|\s+){PARTICLES}{NAME})*{ET_AL})"
    rf",?\s+(\d{{1,4}}[a-z]?(?:[-\u2013]\d{{1,4}})?|n\.d\.)(?:,\s*({PAGES}))?"
)
NUMERIC_CITATION_RE = re.compile(
    r"\[(\d{1,3}(?:\s*[-\u2013,]\s*\d{1,3})*)\]"
)

# Sentence openers that can sit before an author: "However, Smith (2020)".
DISCOURSE_WORDS = {
    "however", "moreover", "furthermore", "additionally", "similarly",
    "conversely", "nevertheless", "therefore", "thus", "consequently",
    "finally", "first", "second", "third", "recently", "later", "indeed",
    "meanwhile", "notably", "also", "but", "and",
}
# Capitalized words followed by a number that are labels, not authors.
NOT_AUTHORS = {
    "jan", "january", "feb", "february", "mar", "march", "apr", "april",
    "may", "jun", "june", "jul", "july", "aug", "august", "sep", "sept",
    "september", "oct", "october", "nov", "november", "dec", "december",
    "since", "in", "by", "until", "before", "after", "from", "circa",
    "version", "figure", "fig", "table", "section", "chapter", "page",
    "step", "phase", "appendix", "equation", "part", "volume", "level",
    "spring", "summer", "autumn", "fall", "winter",
}

# Currencies

CURRENCY_NAMES = {
    "$": "USD", "us$": "USD", "dollar": "USD", "dollars": "USD",
    "c$": "CAD", "ca$": "CAD", "a$": "AUD", "au$": "AUD",
    "\u20ac": "EUR", "euro": "EUR", "euros": "EUR",
    "\u00a3": "GBP", "\u00a5": "JPY", "\u20b9": "INR", "\u20a9": "KRW",
}
CURRENCY_CODES = r"(?:USD|EUR|GBP|JPY|CAD|AUD|INR|KRW|CHF)"
SYMBOLS = r"[$\u20ac\u00a3\u00a5\u20b9\u20a9]"
CURRENCY_BEFORE_RE = re.compile(
    rf"{SIGN}(?P<unit>US\$|CA\$|C\$|AU\$|A\$|{SYMBOLS}|\b{CURRENCY_CODES})"
    rf"\s?(?P<amount>{AMOUNT}){MONEY_MAGNITUDE}"
)
CURRENCY_AFTER_RE = re.compile(
    rf"{SIGN}(?P<amount>{AMOUNT}){MONEY_MAGNITUDE}"
    rf"\s?(?P<unit>[\u20ac\u00a3\u00a5\u20b9\u20a9]|"
    rf"(?:{CURRENCY_CODES}|(?i:dollars?|euros?))\b)"
)

# Percentages and numbers

PERCENT_RE = re.compile(
    rf"{SIGN}(?:(?P<low>{AMOUNT})\s?(?:{DASH}|to)\s?)?(?P<amount>{AMOUNT})\s?"
    rf"(?P<unit>%|(?i:percentage\s+points?\b|percent\b|per\s+cent\b|pp\b))"
)
# Case matters here: "MB" and "Mb", or "mg" and "Mg", are different units.
UNITS = (
    r"(?:km/h|m/s|kg|mg|[\u00b5\u03bc]g|mcg|ng|g|km|cm|mm|nm|[\u00b5\u03bc]m|m|mL|ml|dL|L|"
    r"mmHg|kPa|kHz|MHz|GHz|Hz|kWh|MWh|GWh|TWh|kW|MW|GW|W|V|kcal|kJ|MJ|ppm|ppb|mph|"
    r"ms|KB|MB|GB|TB|h|\u00b0\s?[CF])"
)
MEASURE_RE = re.compile(
    rf"{SIGN}(?P<amount>{AMOUNT})[\s-]?(?P<unit>{UNITS})(?![^\W_])"
)
NUMBER_RE = re.compile(
    rf"(?P<version>\d+(?:\.\d+){{2,}})|{SIGN}(?P<amount>{AMOUNT}){NUMBER_MAGNITUDE}"
)


def canonical_number(raw: str, magnitude: str | None = None) -> str:
    digits = raw.replace(",", "")
    if len(digits) > 24:  # Beyond safe Decimal precision: compare exactly.
        return digits + (f" {magnitude.lower()}" if magnitude else "")
    value = Decimal(digits)
    if magnitude:
        value *= MULTIPLIERS[magnitude.lower()]
    text = format(value, "f")
    return text.rstrip("0").rstrip(".") if "." in text else text


def consume(
    text: str,
    pattern: re.Pattern[str],
    convert: Callable[[re.Match[str]], list[str]],
) -> tuple[list[str], str]:
    """Collect facts matching pattern and return the text with them masked."""
    found: list[str] = []

    def replace(match: re.Match[str]) -> str:
        values = convert(match)
        if not values:
            return match.group(0)
        found.extend(values)
        return MASK * len(match.group(0))

    return found, pattern.sub(replace, text)


def trim_link(link: str) -> str:
    """Drop sentence punctuation, keeping balanced parentheses."""
    while link:
        last = link[-1]
        if last in ".,;:!?'*_\u2019]}":
            link = link[:-1]
        elif last == ")" and link.count(")") > link.count("("):
            link = link[:-1]
        else:
            break
    return link


def extract_links(text: str) -> tuple[list[str], str]:
    found: list[str] = []

    def replace(match: re.Match[str]) -> str:
        raw = match.group(0)
        link = trim_link(raw)
        doi = DOI_URL_RE.fullmatch(link)
        if doi:
            found.append("doi:" + doi.group(1).lower())
        elif re.match(r"(?:doi:|10\.)", link, re.IGNORECASE):
            bare = re.sub(r"^doi:\s*", "", link, flags=re.IGNORECASE)
            found.append("doi:" + bare.lower())
        else:
            found.append(link)
        return MASK * len(link) + raw[len(link):]

    text = URL_RE.sub(replace, text)
    text = DOI_RE.sub(replace, text)
    return found, text


def extract_quotes(text: str) -> list[str]:
    quotes = []
    for match in QUOTE_RE.finditer(text):
        quote = next(group for group in match.groups() if group is not None)
        quote = quote.replace("\u2018", "'").replace("\u2019", "'")
        # Style guides differ on putting a final comma or period inside quotes.
        quote = " ".join(quote.split()).rstrip(".,")
        if quote:
            quotes.append(quote)
    return quotes


def named_date(match: re.Match[str]) -> list[str]:
    parts = match.groupdict()
    month = MONTH_NUMBERS[parts["month"][:3].lower()]
    year = parts.get("year")
    day = parts.get("day")
    if day is None:
        return [f"{year}-{month:02d}"]
    if not 1 <= int(day) <= 31:
        return []
    return [f"{year or '-'}-{month:02d}-{int(day):02d}"]


def extract_dates(text: str) -> tuple[list[str], str]:
    found: list[str] = []
    steps = (
        (ISO_DATE_RE, lambda m: [m.group(0)]),
        (
            SLASH_DATE_RE,
            lambda m: [f"{int(m.group(1))}/{int(m.group(2))}/{m.group(3)}"],
        ),
        (MONTH_DAY_RE, named_date),
        (DAY_MONTH_RE, named_date),
        (MONTH_YEAR_RE, named_date),
    )
    for pattern, convert in steps:
        values, text = consume(text, pattern, convert)
        found.extend(values)
    return found, text


def author_key(authors: str) -> str | None:
    base = re.sub(r",?\s+et\s+al\.?$", "", authors)
    has_et_al = base != authors
    # The last word of each author makes "(World Health Organization, 2020)"
    # match "World Health Organization (2020)".
    names = [
        part.split()[-1].casefold().replace("\u2019", "'")
        for part in re.split(AUTHOR_SEPARATOR, base)
        if part.strip()
    ]
    names = [name for name in names if name not in DISCOURSE_WORDS]
    if not names or any(name in NOT_AUTHORS for name in names):
        return None
    if base.split()[0].casefold() in NOT_AUTHORS:
        return None
    return " & ".join(names) + (" et al." if has_et_al else "")


def citation(authors: str, locator: str, pages: str | None) -> list[str]:
    key = author_key(authors)
    if key is None:
        return []
    value = f"{key}, {locator}".replace("\u2013", "-")
    if pages:
        numbers = "-".join(re.findall(r"\d+", pages))
        value += f", p. {numbers}"
    return [value]


def extract_parenthetical(text: str) -> tuple[list[str], str]:
    found: list[str] = []

    def replace(match: re.Match[str]) -> str:
        segments = []
        for segment in match.group(1).split(";"):
            parsed = SEGMENT_RE.fullmatch(segment.strip())
            values = citation(*parsed.groups()) if parsed else []
            found.extend(values)
            segments.append(MASK * len(segment) if values else segment)
        return "(" + ";".join(segments) + ")"

    return found, PARENTHESES_RE.sub(replace, text)


def numeric_citation(match: re.Match[str]) -> list[str]:
    values: list[str] = []
    for part in match.group(1).split(","):
        bounds = [int(n) for n in re.findall(r"\d+", part)]
        if len(bounds) == 2 and bounds[0] <= bounds[1]:
            values.extend(f"[{n}]" for n in range(bounds[0], bounds[1] + 1))
        else:
            values.extend(f"[{n}]" for n in bounds)
    return values


def extract_citations(text: str) -> tuple[list[str], str]:
    narrative, text = consume(text, NARRATIVE_RE, lambda m: citation(*m.groups()))
    parenthetical, text = extract_parenthetical(text)
    numeric, text = consume(text, NUMERIC_CITATION_RE, numeric_citation)
    return narrative + parenthetical + numeric, text


def signed_amount(match: re.Match[str]) -> str:
    parts = match.groupdict()
    amount = canonical_number(parts["amount"], parts.get("word") or parts.get("letter"))
    return ("-" if match.group("sign") else "") + amount


def money(match: re.Match[str]) -> list[str]:
    unit = match.group("unit")
    return [f"{signed_amount(match)} {CURRENCY_NAMES.get(unit.lower(), unit)}"]


def percentage(match: re.Match[str]) -> list[str]:
    unit = match.group("unit").lower()
    suffix = " pp" if unit == "pp" or unit.startswith("percentage") else "%"
    raw = [value for value in (match.group("low"), match.group("amount")) if value]
    values = [canonical_number(value) + suffix for value in raw]
    if match.group("sign"):
        values[0] = "-" + values[0]
    return values


def measure(match: re.Match[str]) -> list[str]:
    unit = re.sub(r"\s", "", match.group("unit")).replace("\u00b5", "\u03bc")
    return [f"{signed_amount(match)} {unit}"]


def plain_number(match: re.Match[str]) -> list[str]:
    return [match.group("version") or signed_amount(match)]


def extract_facts(text: str) -> dict[str, Counter[str]]:
    # Order matters: specific patterns run before plain numbers.
    quotes = extract_quotes(text)
    links, text = extract_links(text)
    dates, text = extract_dates(text)
    citations, text = extract_citations(text)
    before, text = consume(text, CURRENCY_BEFORE_RE, money)
    after, text = consume(text, CURRENCY_AFTER_RE, money)
    percentages, text = consume(text, PERCENT_RE, percentage)
    measures, text = consume(text, MEASURE_RE, measure)
    numbers, _ = consume(text, NUMBER_RE, plain_number)
    return {
        "links": Counter(links),
        "quotes": Counter(quotes),
        "dates": Counter(dates),
        "citations": Counter(citations),
        "currencies": Counter(before + after),
        "percentages": Counter(percentages),
        "numbers": Counter(measures + numbers),
    }


def compare(original: str, rewritten: str, strict: bool = False) -> dict:
    before = extract_facts(original)
    after = extract_facts(rewritten)
    checks = []
    for category in CATEGORIES:
        old, new = before[category], after[category]
        missing = sorted(old.keys() - new.keys())
        added = sorted(new.keys() - old.keys())
        count_changes = [
            {"value": value, "original": old[value], "rewritten": new[value]}
            for value in sorted(old.keys() & new.keys())
            if old[value] != new[value]
        ]
        failed = bool(missing or added or (strict and count_changes))
        checks.append(
            {
                "category": category,
                "status": "FAIL" if failed else "PASS",
                "checked": len(old),
                "missing": missing,
                "added": added,
                "count_changes": count_changes,
            }
        )
    status = "FAIL" if any(c["status"] == "FAIL" for c in checks) else "PASS"
    return {"tool": "fact-lock", "status": status, "strict": strict, "checks": checks}


def render(report: dict) -> str:
    lines = [f"fact-lock: {report['status']}"]
    for check in report["checks"]:
        lines.append(
            f"  {check['status']}  {check['category']} "
            f"({check['checked']} distinct in original)"
        )
        lines.extend(f"        missing: {value}" for value in check["missing"])
        lines.extend(f"        added:   {value}" for value in check["added"])
        lines.extend(
            f"        repeated: {c['value']} ({c['original']}x -> {c['rewritten']}x)"
            for c in check["count_changes"]
        )
    return "\n".join(lines)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="Check that a rewrite preserved the facts in the original."
    )
    parser.add_argument("--original", required=True, type=Path, help="original text file")
    parser.add_argument("--rewritten", required=True, type=Path, help="rewritten text file")
    parser.add_argument("--json", action="store_true", help="print a JSON report")
    parser.add_argument(
        "--strict",
        action="store_true",
        help="also fail when a fact is repeated a different number of times",
    )
    args = parser.parse_args(argv)

    try:
        original = args.original.read_text(encoding="utf-8-sig")
        rewritten = args.rewritten.read_text(encoding="utf-8-sig")
    except (OSError, UnicodeDecodeError) as error:
        print(f"fact-lock: cannot read input: {error}", file=sys.stderr)
        return 2

    report = compare(original, rewritten, strict=args.strict)
    # ASCII-escaped JSON stays printable on any terminal encoding.
    print(json.dumps(report, indent=2) if args.json else render(report))
    return 0 if report["status"] == "PASS" else 1


if __name__ == "__main__":
    sys.exit(main())
