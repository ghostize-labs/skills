# ghostize-lint

Points out uniform sentence lengths, repeated vocabulary and stock phrases in English prose.

## Install

```text
/plugin marketplace add ghostize-labs/skills
/plugin install ghostize-lint@ghostize-skills
```

Needs Python 3.10 or later. There are no packages to install.

## Try it

- "Lint draft.md and show me the flattest passages."
- "Which stock phrases should I cut from this post?"

You can also run the script yourself from this folder:

```bash
python3 skills/ghostize-lint/scripts/ghostize_lint.py draft.md --max-warnings 5
```

Each warning names a line and a rule, so it can run in CI as well as in an editing session.

Exit codes: `0` passed, `1` found something to review, `2` bad input.

## Limits

The thresholds are editorial defaults. They do not show whether a person or a model wrote the text.

## Privacy

The scripts make no network calls and collect no data. Your coding agent may send text it reads to its own model provider.

[MIT license](https://github.com/ghostize-labs/skills/blob/main/LICENSE) · [Report a problem](https://github.com/ghostize-labs/skills/issues)
