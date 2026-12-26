#!/usr/bin/env python3
"""Run the shared golden fixtures against the Python skill scripts."""

import importlib.util
import json
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
FIXTURES = json.loads((ROOT / "packages/core/src/fixtures/parity.json").read_text("utf-8"))


def load(skill: str, script: str):
    path = ROOT / "skills" / skill / "scripts" / f"{script}.py"
    spec = importlib.util.spec_from_file_location(f"{skill}.{script}", path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


class Parity(unittest.TestCase):
    # detector-readiness-audit carries its own copies, so test both.
    def test_fact_lock(self):
        for skill in ("fact-lock", "detector-readiness-audit"):
            module = load(skill, "fact_lock")
            for case in FIXTURES["factLock"]:
                expected = "PASS" if case["expected"]["passed"] else "FAIL"
                for strict in (True,) if case.get("repeatCount") else (True, False):
                    with self.subTest(skill=skill, case=case["id"], strict=strict):
                        report = module.compare(case["original"], case["rewritten"], strict=strict)
                        self.assertEqual(report["status"], expected)

    def test_hidden_characters(self):
        for skill in ("watermark-scrub", "detector-readiness-audit"):
            module = load(skill, "watermark_scrub")
            for case in FIXTURES["hiddenCharacters"]:
                with self.subTest(skill=skill, case=case["id"]):
                    result = module.scrub(case["text"], "fr" if case["preserveFrench"] else "en")
                    self.assertEqual(result["text"], case["cleanedText"])
                    tracked = len(result["findings"]) + sum(result["preserved"].values())
                    self.assertEqual(tracked, sum(case["countsByFamily"].values()))


if __name__ == "__main__":
    unittest.main()
