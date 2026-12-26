# fact-lock

Checks that an edit kept every number, date, currency amount, quotation, link and citation from the original.

## Install

```text
/plugin marketplace add ghostize-labs/skills
/plugin install fact-lock@ghostize-skills
```

Needs Python 3.10 or later. There are no packages to install.

## Try it

- "Check that final.md kept every figure from draft.md."
- "Did my last edit to report.md change any numbers or quotations?"

You can also run the script yourself from this folder:

```bash
python3 skills/fact-lock/scripts/fact_lock.py --original draft.md --rewritten final.md
```

`$1.5 million` and `$1,500,000` count as the same fact, and so do `March 5, 2024` and `2024-03-05`. A change from `12 mg` to `21 mg` fails.

Exit codes: `0` passed, `1` found something to review, `2` bad input.

## Limits

It checks that facts were kept, not that they are true. It does not notice two values swapped between subjects.

## Privacy

The scripts make no network calls and collect no data. Your coding agent may send text it reads to its own model provider.

[MIT license](https://github.com/ghostize-labs/skills/blob/main/LICENSE) · [Report a problem](https://github.com/ghostize-labs/skills/issues)
