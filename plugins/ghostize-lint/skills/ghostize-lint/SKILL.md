---
name: ghostize-lint
description: Lint English prose for monotonous sentence lengths, repetitive vocabulary and stock AI phrases. Use when the user asks to review a draft for robotic, generic or cliched writing, or wants a repeatable prose check in an editing workflow or CI.
license: MIT
---

# Ghostize Lint

Point out places where prose sounds flat or formulaic, then fix them by editing for meaning.

## Steps

1. From this skill's directory, run:

   ```bash
   python3 scripts/ghostize_lint.py draft.md
   ```

   Use `-` to read from standard input and `--json` for structured output.
2. Read each flagged passage in context. A warning is a prompt to look, not proof of a problem.
3. Suggest specific edits:
   - **Stock phrase**: say the concrete thing, or cut the phrase.
   - **Uniform run**: combine related sentences, or let an important one stand alone.
   - **Low variation**: check whether every sentence follows the same pattern.
   - **Repetitive vocabulary**: remove repeated ideas before reaching for synonyms.
4. Keep the author's meaning and voice. Never add errors, invented anecdotes or random variation to change a metric.
5. If the text contains facts, compare the edit with the original using the `fact-lock` skill.

## Metrics

| Metric | Meaning | Default warning |
| --- | --- | --- |
| Burstiness CV | Standard deviation of sentence length divided by the mean | Below 0.35, with at least 5 sentences |
| Moving TTR | Average share of distinct words in each 50-word window | Below 0.65, with at least 50 words |
| Uniform run | Consecutive sentences whose lengths differ by 2 words or fewer | 4 or more sentences |
| Stock phrases | Matches from a built-in list | Every match |

## Use in CI

`--max-warnings` sets how many warnings are allowed. The default is `0`.

```bash
python3 scripts/ghostize_lint.py draft.md --max-warnings 5
```

It exits with `0` when within the limit, `1` when over it and `2` for an input error.

## Limits

- The thresholds are editorial defaults, not scientific cutoffs.
- The results do not show whether a person or a model wrote the text, and they do not predict a detector score.
- Technical, legal and instructional writing is often uniform for good reason.
- The phrase list and sentence splitter are designed for English.
