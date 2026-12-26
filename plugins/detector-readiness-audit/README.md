# detector-readiness-audit

Walks through a short check before publishing: rules, facts, hidden characters, prose, disclosure and records.

## Install

```text
/plugin marketplace add ghostize-labs/skills
/plugin install detector-readiness-audit@ghostize-skills
```

Needs Python 3.10 or later. There are no packages to install.

## Try it

- "Audit final.md before I publish it. The earlier version is draft.md."
- "What do I need to disclose or verify before submitting this article?"

You can also run the script yourself from this folder:

```bash
python3 skills/detector-readiness-audit/scripts/fact_lock.py --original draft.md --rewritten final.md
```

All three scripts it uses are included, so no other plugin is needed. Each check is reported as pass, needs attention or not run.

Exit codes: `0` passed, `1` found something to review, `2` bad input.

## Limits

It does not predict or guarantee a detector result. If a school, publisher or client does not allow AI use, it says so and does not help hide it.

## Privacy

The scripts make no network calls and collect no data. Your coding agent may send text it reads to its own model provider.

[MIT license](https://github.com/ghostize-labs/skills/blob/main/LICENSE) · [Report a problem](https://github.com/ghostize-labs/skills/issues)
