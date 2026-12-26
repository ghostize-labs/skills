---
name: citation-lint
description: Check that in-text citations match the reference list, and lint or format references in APA 7, IEEE, Chicago or CSE. Use when a document has citations and a reference list, when references were added, removed or renumbered, or when the user asks for missing, uncited or mismatched sources.
license: MIT
---

# Citation Lint

Find citation problems in a document, then report them. The script needs Node.js 20 or later, has no packages to install and makes no network calls.

## Match citations with references

From this skill's directory, run:

```bash
node scripts/citation_lint.mjs cite paper.md --json
```

The reference list must be in the same file, under its own heading, such as "References". The style is detected; set it with `--style author-year` or `--style numeric`.

| Finding | Meaning |
| --- | --- |
| `CITE_MISSING_REFERENCE` | Cited in the text, but not in the list |
| `CITE_NEVER_CITED` | In the list, but never cited |
| `CITE_YEAR_MISMATCH` | The citation and the reference give different years |

## Check or format a reference list

Keep the references in their own file, as BibTeX or one reference per line:

```bash
node scripts/citation_lint.mjs cite paper.md --format ieee --references refs.bib --json
node scripts/citation_lint.mjs apa7 --check references.txt --json
```

`--format` accepts `ieee`, `chicago-notes`, `chicago-author-date`, `cse-sequence`, `cse-name` and `cse-name-year`. `apa7` migrates an APA 6 list to APA 7; run it on a reference list only, not on a whole document.

Without `--json`, stdout has only the report or the formatted list. `apa7 --write` edits the file in place. Ask before using it.

## Act on the result

1. Exit `0`: nothing to fix. Exit `1`: read `findings`. Exit `2`: correct the command. Exit `3`: report the failure; do not count it as a pass.
2. Show the user each finding with the citation or reference it names.
3. Fix only what the document or the source settles. If a title, page, year or author is missing, ask for the source. Never invent one.
4. Run the check again after any edit.

## Limits

- It does not check that a source exists, is accurate or supports the claim.
- References are read by pattern, so an unusual layout can be misread. Compare a surprising finding with the document before changing anything.
- Input is limited to 2 MB, or 500,000 characters for the CSE formats.
