# watermark-scrub

Finds invisible Unicode characters, such as zero-width spaces and non-breaking spaces, and writes a cleaned copy.

## Install

```text
/plugin marketplace add ghostize-labs/skills
/plugin install watermark-scrub@ghostize-skills
```

Needs Python 3.10 or later. There are no packages to install.

## Try it

- "Check notes.md for hidden characters."
- "Why does search fail on this pasted paragraph? Look for invisible characters."

You can also run the script yourself from this folder:

```bash
python3 skills/watermark-scrub/scripts/watermark_scrub.py --check notes.md
```

Emoji sequences, joiners needed by scripts such as Persian and Hindi, and direction marks in right-to-left text are kept. Add `--locale fr` to keep French spacing.

Exit codes: `0` passed, `1` found something to review, `2` bad input.

## Limits

Hidden characters do not show who wrote a text. Word processors and websites add them too. Statistical watermarks carried by word choice are not detected or changed.

## Privacy

The scripts make no network calls and collect no data. Your coding agent may send text it reads to its own model provider.

[MIT license](https://github.com/ghostize-labs/skills/blob/main/LICENSE) · [Report a problem](https://github.com/ghostize-labs/skills/issues)
