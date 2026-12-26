---
name: fact-lock
description: Verify that a rewrite kept every percentage, currency amount, date, number, quotation, URL, DOI and citation from the original. Use after rewriting, paraphrasing, shortening or translating text that contains facts, or when the user asks whether an edit changed any facts.
license: MIT
---

# Fact Lock

Compare the text before and after an edit. The script reports facts that disappeared and facts that were not in the original.

## Steps

1. Save the untouched original and the rewrite as separate UTF-8 files. Never reconstruct the original from memory.
2. From this skill's directory, run:

   ```bash
   python3 scripts/fact_lock.py --original original.md --rewritten rewritten.md
   ```

   Add `--json` for structured output. Add `--strict` to fail when a fact is repeated a different number of times. The `ghostize` CLI and MCP server always apply that stricter rule.
3. If it exits with `1`, review each item:
   - **missing**: in the original but not in the rewrite
   - **added**: in the rewrite but not in the original
4. Correct the rewrite using the original wording and run the check again.
5. If a difference is intentional, tell the user what changed and why. Do not report it as a pass.

Exit codes are `0` for PASS, `1` for FAIL and `2` for an input error.

## What counts as the same

- `$1.5 million`, `$1.5M` and `$1,500,000`
- `35%` and `35 percent`
- `12 mg` and `12mg`, but not `12 g`
- `March 5, 2024`, `5 March 2024` and `2024-03-05`
- `(Smith, 2020)` and `Smith (2020)`
- `[1-3]` and `[1, 2, 3]`

## Limits

- It checks preservation, not truth. A false claim copied faithfully will pass.
- It does not notice two values swapped between subjects. Read those sentences yourself.
- Spelled-out numbers such as "twelve" are not recognized, so changing "12" to "twelve" is reported.
- Ordered-list numbers count as numbers.
- Only double quotation marks and guillemets are treated as quotations.
- Units are compared only when abbreviated, such as `mg`, `km` or `MB`.
- Unusual citation formats may be checked only through their years and page numbers.

A PASS means no tracked difference was found. Names, negations and causal claims still need a human read.
