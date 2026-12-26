---
name: detector-readiness-audit
description: Run a pre-publish audit of an AI-assisted draft, covering fact preservation, hidden characters, prose quality, disclosure rules and the limits of AI detectors. Use when the user asks for a final check before publishing or submitting, or is worried about how an AI detector may read their text.
license: MIT
---

# Detector Readiness Audit

Check that a draft is accurate, readable and ready to publish. This audit does not predict or guarantee a detector result.

The scripts are included in this skill and need Python 3.10 or later, with no packages to install. Run them from this skill's directory. If a script cannot run, say so and mark that check as **not run**.

## Checklist

1. **Rules.** Ask where the text will appear and whether that school, publisher, client or employer limits AI use or requires disclosure. If AI use is not allowed, say so plainly and do not help hide it.
2. **Facts.** If an earlier version exists, compare it with the draft:

   ```bash
   python3 scripts/fact_lock.py --original original.md --rewritten final.md
   ```

   Resolve every missing or added item. Then check important claims against their sources, because this script cannot tell whether a claim is true.
3. **Hidden characters.** Look for invisible Unicode:

   ```bash
   python3 scripts/watermark_scrub.py --check final.md
   ```

4. **Prose.** Review rhythm, repetition and stock phrases:

   ```bash
   python3 scripts/ghostize_lint.py final.md
   ```

   Fix what hurts the reader. Do not add mistakes or odd wording to change a score.
5. **Voice.** Ask the author to read the draft and confirm that it says what they mean. Mark any example or opinion that needs their own input. Never invent one.
6. **Recheck.** If steps 3 to 5 changed the text, repeat the fact check.
7. **Records.** Suggest keeping notes, sources and dated drafts. They show how the work was made far better than a detector score does.

## Report

Give each check one status: **pass**, **needs attention** or **not run**. Then list:

- what must be fixed before publishing
- what the author must decide or verify
- any disclosure that is required

Do not combine the results into a single score or a "human" percentage.

## About detectors

- Detectors make mistakes in both directions, and their results can change between versions and text types.
- `ghostize_lint.py` measures style. It is not a detector and does not imitate one.
- A detector score alone does not prove who wrote a text.

Ghostize publishes its evaluation information at [ghostize.com/eval](https://ghostize.com/eval). Product information is at [ghostize.com](https://ghostize.com).

**Disclaimer:** Ghostize and this skill are not affiliated with, endorsed by or sponsored by Pangram or any other AI detection company. Product names belong to their respective owners.
