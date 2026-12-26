import json
import subprocess
import sys
import unittest
from pathlib import Path

SCRIPT = Path(__file__).resolve().parents[1] / "scripts" / "watermark_scrub.py"
sys.path.insert(0, str(SCRIPT.parent))

import watermark_scrub  # noqa: E402


def clean(text, locale="en"):
    return watermark_scrub.scrub(text, locale)["text"]


class ScrubTests(unittest.TestCase):
    def test_removes_zero_width_space(self):
        result = watermark_scrub.scrub("Hel\u200blo")
        self.assertEqual(result["text"], "Hello")
        self.assertEqual(result["findings"][0]["codepoint"], "U+200B")
        self.assertEqual(result["findings"][0]["column"], 4)

    def test_removes_other_invisible_characters(self):
        self.assertEqual(clean("\ufeffco\u00adop\u2060er"), "cooper")

    def test_replaces_no_break_spaces_with_spaces(self):
        self.assertEqual(clean("one\u00a0two\u202fthree"), "one two three")

    def test_replaces_em_space_and_other_typographic_spaces(self):
        self.assertEqual(clean("one\u2003two\u2009three"), "one two three")
        self.assertEqual(clean("un\u2003deux", "fr"), "un deux")

    def test_removes_direction_marks_from_left_to_right_text(self):
        result = watermark_scrub.scrub("one\u200e two \u202ethree\u202c")
        self.assertEqual(result["text"], "one two three")
        self.assertEqual(result["findings"][0]["name"], "LEFT-TO-RIGHT MARK")

    def test_keeps_direction_marks_in_right_to_left_text(self):
        for text in ("\u05e9\u05dc\u05d5\u05dd\u200e (ok)", "See \u2067\u05e9\u05dc\u2069 now"):
            with self.subTest(text=text):
                self.assertEqual(clean(text), text)

    def test_removes_tag_characters_but_keeps_flags(self):
        wales = "\U0001f3f4\U000e0067\U000e0062\U000e0077\U000e006c\U000e0073\U000e007f"
        self.assertEqual(clean(f"Hi\U000e0041 {wales}"), f"Hi {wales}")

    def test_preserves_emoji_joiner(self):
        family = "\U0001f468\u200d\U0001f469\u200d\U0001f467"
        result = watermark_scrub.scrub(family)
        self.assertEqual(result["text"], family)
        self.assertEqual(result["findings"], [])
        self.assertEqual(result["preserved"], {"U+200D": 2})

    def test_preserves_persian_non_joiner(self):
        word = "\u0645\u06cc\u200c\u062e\u0648\u0627\u0647\u0645"
        self.assertEqual(clean(word), word)

    def test_removes_joiner_inside_ascii_word(self):
        self.assertEqual(clean("wa\u200dter"), "water")

    def test_french_locale_preserves_spacing(self):
        text = "\u00ab\u00a0Vraiment\u202f?\u00a0\u00bb Oui, 10\u202f000\u00a0\u20ac."
        self.assertEqual(clean(text, "fr"), text)
        self.assertEqual(clean(text, "fr-CA"), text)

    def test_french_locale_still_cleans_stray_characters(self):
        self.assertEqual(clean("bon\u200bjour\u00a0monde", "fr"), "bonjour monde")

    def test_default_locale_normalizes_french_spacing(self):
        self.assertEqual(clean("Vraiment\u202f?"), "Vraiment ?")


class CommandLineTests(unittest.TestCase):
    def run_cli(self, text, *args):
        return subprocess.run(
            [sys.executable, str(SCRIPT), *args, "-"],
            input=text.encode("utf-8"),
            capture_output=True,
        )

    def test_check_exit_codes(self):
        self.assertEqual(self.run_cli("a\u200bb", "--check").returncode, 1)
        self.assertEqual(self.run_cli("ab", "--check").returncode, 0)

    def test_clean_writes_only_the_text(self):
        result = self.run_cli("a\u200bb\r\n", "--clean")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(result.stdout, b"ab\r\n")

    def test_json_report(self):
        result = self.run_cli("a\u200bb", "--clean", "--json")
        report = json.loads(result.stdout)
        self.assertEqual(result.returncode, 0)
        self.assertEqual(report["counts"], {"U+200B": 1})
        self.assertEqual(report["text"], "ab")


if __name__ == "__main__":
    unittest.main()
