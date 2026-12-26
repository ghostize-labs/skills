# Detector disagreement: evaluation protocol

**Status: protocol only. No results have been collected.** This folder contains no detector scores.

**Question:** when four AI-text detectors check the same 60 texts, how often do they give different answers?

This protocol measures agreement between detectors. It does not rank them, and disagreement alone does not show which detector is wrong.

## Conflict of interest

Ghostize runs this evaluation and sells a rewriting product. It could benefit commercially if detectors looked unreliable. To limit that bias:

- The texts, prompts, label rules, and analysis code are fixed before any detector is run.
- Every run is published, including results that are unfavorable to Ghostize.
- No text in the set is produced or edited with Ghostize.
- Anyone can recompute the results from the published records.

Published evidence also points the other way. One study found that Pangram 4 caught 98.83% of text across 13 commercial humanizers ([arXiv:2607.27183](https://arxiv.org/abs/2607.27183)). Any report based on this protocol must cite that finding.

## Texts

There are 60 texts of 300 to 600 words, in English. Each category has 20 texts, five in each of four genres.

| Category | IDs | Content |
| --- | --- | --- |
| `human` | `human-01` to `human-20` | Published before 2020 under CC BY or CC0, or in the public domain |
| `llm` | `llm-01` to `llm-20` | Unedited LLM output from the prompts below |
| `human_edited_llm` | `edited-01` to `edited-20` | The `llm` text with the same number, edited by a person |

Genres follow the number in the ID:

| Numbers | Genre |
| --- | --- |
| 01–05 | `academic` |
| 06–10 | `news` |
| 11–15 | `essay` |
| 16–20 | `technical` |

### Selection and editing rules

- **Human texts:** use the first 300 to 600 words that end at a paragraph break. Remove headings, captions, and reference lists. Record the title, author, URL, and license.
- **LLM texts:** use one model, its default settings, and a new conversation for each prompt. Keep the first output. Regenerate only if it falls outside the length range, and log every regeneration.
- **Edited texts:** one person changes at least 25% of the words by hand, without AI tools, and keeps the facts the same. Record the editor's initials and the time spent.

### Locked prompts

Replace `{topic}` with the topic for that number. Change nothing else.

| Genre | Prompt |
| --- | --- |
| `academic` | `Write a 450-word introduction to a university paper about {topic}. Use continuous paragraphs without headings or references.` |
| `news` | `Write a 450-word explanatory news article about {topic}. Use continuous paragraphs without headings or invented quotations.` |
| `essay` | `Write a 450-word personal essay about {topic}. Use continuous paragraphs without headings.` |
| `technical` | `Write a 450-word technical explanation of {topic} for a new engineer. Use continuous paragraphs without headings, lists or code.` |

| No. | Topic | No. | Topic |
| --- | --- | --- | --- |
| 01 | urban heat islands | 11 | learning to cook for other people |
| 02 | the causes of coral bleaching | 12 | moving to a new city |
| 03 | sleep and memory | 13 | a teacher who changed your mind |
| 04 | the spread of the printing press | 14 | giving up a hobby |
| 05 | minimum wage policy | 15 | walking the same route every day |
| 06 | why cities replace old water pipes | 16 | how DNS resolution works |
| 07 | how wildfire smoke travels | 17 | how a heat pump moves heat |
| 08 | the decline of local newspapers | 18 | how database indexes speed up queries |
| 09 | how countries prepare for a census | 19 | how GPS receivers find a position |
| 10 | why some bridges are closed to trucks | 20 | how error-correcting codes work |

## Schedule

| Step | Date |
| --- | --- |
| Texts and generator model frozen | 2027-01-15 |
| Detector runs | 2027-01-18 to 2027-01-24 |
| Records and analysis published | 2027-02-15 |

Before the freeze date, record the exact LLM model ID and the SHA-256 hash of each text in the amendment log. If they are not recorded by then, postpone the runs and log the new dates.

## Detector runs

The detectors are Pangram, GPTZero, Copyleaks, and Originality.ai.

1. Check each text once with each detector, for 240 runs. All runs must fall within seven days.
2. Use the default settings of each detector's web interface. Record the plan and any displayed model version in `notes`.
3. Paste the frozen text exactly. Do not reword and check it again.
4. If a run fails with an error, repeat it and explain why in `notes`. Never repeat a run because of its result.
5. Take a full-page screenshot that shows the text, the result, and the date. Save it as PNG and record its SHA-256 hash. Remove account details from the published copy, and say so in `notes`.

```bash
shasum -a 256 screenshot.png
```

## Records

Store one JSON object per line, one line per run. [`protocol.schema.json`](./protocol.schema.json) defines the fields.

- `raw_label` is the detector's wording, copied exactly.
- `raw_score` is the displayed number without a percent sign, or `null` if none is shown. State its unit in `notes`.
- Scores are never compared across detectors, because they measure different things.

## Analysis

The script maps each `raw_label` to `human`, `ai`, or `mixed`. "AI-assisted" labels count as `mixed`. A label that is not in the map fails validation. To add one, log an amendment and pass it with `--label-map`.

For each of the six detector pairs, the script reports:

- The number of texts both detectors checked
- The disagreement rate
- Cohen's kappa, or `null` when it is undefined because both detectors gave every text the same single label

It also reports label counts by detector and category. No other analysis is pre-registered, so label any addition as exploratory.

```bash
# Check the math on synthetic fixtures
python3 run_protocol.py --self-test

# Check a dataset against the protocol
python3 run_protocol.py --validate runs.jsonl

# Export the results
python3 run_protocol.py --analyze runs.jsonl --out-json summary.json --out-csv summary.csv
```

The script needs Python 3.10 or later and nothing else. Use `--allow-incomplete` to work with a partial dataset. The output is then marked incomplete and must not be published as the result.

## Limits

- Sixty texts are too few for precise estimates or for claims about a single genre.
- The results cover English texts, one LLM, and one week. Detectors change over time.
- Older public texts may appear in detector training data, which could affect the human category.
- `llm` and `edited` texts with the same number are related, so the 60 texts are not fully independent.

## Amendments

Add a dated row for every change. Do not edit the protocol silently.

| Date | Change | Reason |
| --- | --- | --- |
| None | | |
