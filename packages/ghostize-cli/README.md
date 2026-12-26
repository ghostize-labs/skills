# ghostize

Checks facts, hidden characters and citations in text files. It runs locally, prints JSON when asked, and returns exit codes that scripts and coding agents can act on. Needs Node.js 20 or later.

> **Status, 2026-12-26:** not on npm yet. The `npx` commands below work once `ghostize@0.2.0` is published. Until then, [build it from source](#build-from-source).

```bash
git show HEAD:paper.md | npx -y ghostize@0.2.0 fact-lock --original - --rewritten paper.md
```

```text
fact-lock: 1 altered, 0 dropped, 0 added, 4 kept
  Quantity changed from "12 mg" to "21 mg".
```

## Commands

| Command | What it does | Exits 1 when |
| --- | --- | --- |
| `scrub [FILE]` | Prints the text without hidden characters. `--check` only reports; `--write` edits the file. | `--check` finds a character to clean |
| `fact-lock --original A --rewritten B` | Compares numbers, units, dates, citations and quotations | A fact was dropped, altered or added |
| `rhythm [FILE]` | Measures sentence length, variation and stock phrases | Never |
| `cite [FILE]` | Matches citations with the reference list | An entry is missing, uncited or has the wrong year |
| `cite [FILE] --format F --references R` | Formats references as `ieee`, `chicago-notes`, `chicago-author-date`, `cse-sequence`, `cse-name` or `cse-name-year` | IEEE linting finds an error |
| `apa7 [FILE]` | Migrates an APA 6 reference list to APA 7. Also takes `--check` and `--write`. | `--check` finds a line to fix or review |
| `mcp` | Runs the local MCP server | |
| `doctor` | Checks the installation. `--snippet claude\|codex\|gemini` prints instructions to add to your repository. | A check fails |

Add `--help` to any command for details.

## Input and output

- Without a file, or with `-`, input comes from stdin.
- stdout has only the result. Messages go to stderr.
- No command changes a file unless you pass `--write`.
- Files must be UTF-8 and at most 2 MB. The CSE formats accept up to 500,000 characters.
- No network calls and no telemetry.

## Exit codes

| Code | Meaning |
| --- | --- |
| `0` | Completed; nothing to fix |
| `1` | Completed; findings to review |
| `2` | Wrong command or input |
| `3` | Internal error. Do not count it as a pass. |

## JSON

`--json` prints one object for every outcome, errors included:

```json
{
  "schema": "ghostize.result/v1",
  "tool": "fact-lock",
  "version": "0.2.0",
  "ok": false,
  "exitCode": 1,
  "summary": "1 altered, 0 dropped, 0 added",
  "findings": [
    {
      "code": "FACT_ALTERED",
      "severity": "error",
      "message": "Quantity changed from \"12 mg\" to \"21 mg\".",
      "before": "12 mg",
      "after": "21 mg"
    }
  ],
  "result": { "passed": false, "keptCount": 0, "dropped": [], "altered": [{ "type": "quantity", "before": "12 mg", "after": "21 mg" }], "added": [] },
  "error": null
}
```

`findings[].code` values are stable. Removing or renaming a field requires `ghostize.result/v2`.

## Limits

- `fact-lock` checks that facts were kept, not that they are true.
- `cite` does not check that a source exists or supports a claim.
- `scrub` and `rhythm` cannot show who or what wrote a text.

## Build from source

```bash
git clone https://github.com/ghostize-labs/skills.git ghostize-skills
cd ghostize-skills/packages/ghostize-cli
npm ci && npm test
node dist/cli.js doctor
```

[MIT license](LICENSE) · [ghostize.com](https://ghostize.com)
