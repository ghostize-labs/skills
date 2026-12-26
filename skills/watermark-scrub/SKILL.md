---
name: watermark-scrub
description: Find and clean invisible Unicode characters such as zero-width spaces, word joiners, byte order marks, soft hyphens and non-breaking spaces. Use when pasted text has hidden characters, broken search or diffs, odd spacing, or when the user asks to check text for invisible characters.
license: MIT
---

# Watermark Scrub

Find hidden characters in text and clean them without damaging characters that carry meaning.

## Steps

1. Check first. From this skill's directory, run:

   ```bash
   python3 scripts/watermark_scrub.py --check input.md
   ```

2. Tell the user which characters were found and where.
3. Write a cleaned copy:

   ```bash
   python3 scripts/watermark_scrub.py --clean input.md > cleaned.md
   ```

   Do not redirect output to the input file, because the shell would empty it before it is read.
4. For French text, add `--locale fr` to both commands.

Add `--json` for structured output. With `--clean`, the JSON includes the cleaned text. Use `-` as the path to read from standard input.

`--check` exits with `0` if the text is clean and `1` if it is not. `--clean` exits with `0` when it succeeds. Input errors exit with `2`.

## What it changes

| Character | Action |
| --- | --- |
| `U+200B` zero-width space | Removed |
| `U+2060` word joiner | Removed |
| `U+FEFF` byte order mark | Removed |
| `U+00AD` soft hyphen | Removed |
| `U+202F` narrow no-break space | Replaced with a normal space |
| `U+00A0` no-break space | Replaced with a normal space |
| `U+2002` to `U+200A`, including `U+2003` em space | Replaced with a normal space |
| `U+200E`, `U+200F`, `U+202A` to `U+202E`, `U+2066` to `U+2069` direction marks | Removed, unless next to right-to-left text |
| `U+E0000` to `U+E007F` tag characters | Removed, unless part of an emoji flag |
| `U+200D` joiner, `U+200C` non-joiner | Kept, unless between two ASCII letters or digits |

With `--locale fr`, no-break spaces are kept next to French punctuation and after digits.

## Limits

- Hidden characters do not prove that AI wrote a text. Word processors, websites and typesetting tools add them too.
- This does not detect or remove statistical watermarks, which are carried by word choice.
- Thai, Khmer, Lao and Burmese text can use `U+200B` to mark line breaks. Do not clean those texts without asking the user.
- Non-breaking spaces can be deliberate, for example between a number and its unit.
