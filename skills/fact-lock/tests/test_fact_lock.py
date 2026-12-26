import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

SCRIPT = Path(__file__).resolve().parents[1] / "scripts" / "fact_lock.py"
sys.path.insert(0, str(SCRIPT.parent))

import fact_lock  # noqa: E402


def check(report, category):
    return next(c for c in report["checks"] if c["category"] == category)


class CompareTests(unittest.TestCase):
    def test_changed_percentage_fails(self):
        report = fact_lock.compare(
            "Retention rose by 35% last year.",
            "Last year, retention rose by 53%.",
        )
        self.assertEqual(report["status"], "FAIL")
        percentages = check(report, "percentages")
        self.assertEqual(percentages["missing"], ["35%"])
        self.assertEqual(percentages["added"], ["53%"])

    def test_dropped_citation_fails(self):
        report = fact_lock.compare(
            "Sleep improves recall (Smith & Jones, 2020).",
            "Sleep improves recall.",
        )
        self.assertEqual(report["status"], "FAIL")
        self.assertEqual(check(report, "citations")["missing"], ["smith & jones, 2020"])

    def test_dropped_mla_and_numeric_citations_fail(self):
        report = fact_lock.compare(
            "The light fades (Woolf 42). Others agree [1-3].",
            "The light fades. Others agree [1, 3].",
        )
        self.assertEqual(check(report, "citations")["missing"], ["[2]", "woolf, 42"])

    def test_narrative_citation_matches_parenthetical(self):
        report = fact_lock.compare(
            "Sleep improves recall (Smith & Jones, 2020).",
            "However, Smith and Jones (2020) found that sleep improves recall.",
        )
        self.assertEqual(report["status"], "PASS")

    def test_intact_currency_passes(self):
        original = "The round closed at $1.5 million."
        for rewritten in (
            "They closed a $1.5 million round.",
            "They closed a $1.5M round.",
            "They closed a $1,500,000 round.",
        ):
            with self.subTest(rewritten=rewritten):
                self.assertEqual(fact_lock.compare(original, rewritten)["status"], "PASS")

    def test_changed_currency_unit_fails(self):
        report = fact_lock.compare("It costs $40.", "It costs \u20ac40.")
        self.assertEqual(check(report, "currencies")["status"], "FAIL")

    def test_changed_measurement_unit_fails(self):
        report = fact_lock.compare("Take 12 mg daily.", "Take 12 g daily.")
        self.assertEqual(check(report, "numbers")["missing"], ["12 mg"])
        self.assertEqual(check(report, "numbers")["added"], ["12 g"])

    def test_measurement_spacing_does_not_matter(self):
        for rewritten in ("Take 12mg daily.", "A 12-mg daily dose."):
            with self.subTest(rewritten=rewritten):
                report = fact_lock.compare("Take 12 mg daily.", rewritten)
                self.assertEqual(report["status"], "PASS")

    def test_quote_change_fails(self):
        report = fact_lock.compare(
            'She said, "We will ship in spring."',
            'She said, "We might ship in spring."',
        )
        self.assertEqual(report["status"], "FAIL")
        self.assertEqual(check(report, "quotes")["missing"], ["We will ship in spring"])

    def test_equivalent_dates_pass(self):
        for rewritten in ("It opened on 5 March 2024.", "It opened on 2024-03-05."):
            with self.subTest(rewritten=rewritten):
                report = fact_lock.compare("It opened on March 5, 2024.", rewritten)
                self.assertEqual(report["status"], "PASS")

    def test_changed_url_fails(self):
        report = fact_lock.compare(
            "See https://example.com/a.", "See https://example.com/b."
        )
        self.assertEqual(check(report, "links")["missing"], ["https://example.com/a"])

    def test_repeat_count_only_fails_in_strict_mode(self):
        original = "We hired 12 people. All 12 stayed."
        rewritten = "We hired 12 people, and all stayed."
        self.assertEqual(fact_lock.compare(original, rewritten)["status"], "PASS")
        self.assertEqual(
            fact_lock.compare(original, rewritten, strict=True)["status"], "FAIL"
        )


class CommandLineTests(unittest.TestCase):
    def run_cli(self, original, rewritten):
        with tempfile.TemporaryDirectory() as directory:
            before = Path(directory) / "original.md"
            after = Path(directory) / "rewritten.md"
            before.write_text(original, encoding="utf-8")
            after.write_text(rewritten, encoding="utf-8")
            return subprocess.run(
                [
                    sys.executable, str(SCRIPT),
                    "--original", str(before),
                    "--rewritten", str(after),
                    "--json",
                ],
                capture_output=True,
                text=True,
            )

    def test_json_failure(self):
        result = self.run_cli("Up 35%.", "Up 53%.")
        self.assertEqual(result.returncode, 1, result.stderr)
        report = json.loads(result.stdout)
        self.assertEqual(report["status"], "FAIL")
        self.assertEqual(check(report, "percentages")["added"], ["53%"])

    def test_json_pass(self):
        result = self.run_cli("Up 35%.", "It rose 35 percent.")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(json.loads(result.stdout)["status"], "PASS")

    def test_missing_file_exits_2(self):
        result = subprocess.run(
            [
                sys.executable, str(SCRIPT),
                "--original", "does-not-exist.md",
                "--rewritten", "does-not-exist.md",
            ],
            capture_output=True,
            text=True,
        )
        self.assertEqual(result.returncode, 2)


if __name__ == "__main__":
    unittest.main()
