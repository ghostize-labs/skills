# Ghostize Skills

Four open-source agent skills for checking AI-assisted writing before you publish it. The scripts use only the Python 3.10+ standard library.

| Skill | What it does |
| --- | --- |
| `fact-lock` | Compares an original with its rewrite and fails if a number, date, currency, quote, link or citation changed. |
| `watermark-scrub` | Finds and cleans invisible Unicode characters while keeping emoji, joiner-dependent scripts and French spacing intact. |
| `ghostize-lint` | Flags uniform sentence rhythm, repetitive vocabulary and stock AI phrases. |
| `detector-readiness-audit` | Walks through a short pre-publish checklist that uses the other skills. |

Made by [Ghostize](https://ghostize.com). API and integration docs are at [ghostize.com/developers](https://ghostize.com/developers).

## Install

### Claude Code

```text
/plugin marketplace add ghostize/ghostize-skills
/plugin install fact-lock@ghostize-skills
/plugin install watermark-scrub@ghostize-skills
/plugin install ghostize-lint@ghostize-skills
/plugin install detector-readiness-audit@ghostize-skills
```

`detector-readiness-audit` works best with the other three installed.

### Cursor

From your project root:

```bash
git clone https://github.com/ghostize/ghostize-skills.git /tmp/ghostize-skills
mkdir -p .cursor/skills
cp -R /tmp/ghostize-skills/plugins/*/skills/* .cursor/skills/
```

### Codex

From your project root:

```bash
git clone https://github.com/ghostize/ghostize-skills.git /tmp/ghostize-skills
mkdir -p .agents/skills
cp -R /tmp/ghostize-skills/plugins/*/skills/* .agents/skills/
```

### SkillsMP

Search for `ghostize` on [SkillsMP](https://skillsmp.com). If a skill is not indexed yet, copy its folder from `plugins/<name>/skills/<name>/` into your agent's skills directory.

### MCP server

The MCP server is a separate npm package:

```bash
npx -y @ghostize/mcp
```

Add it to Claude Code:

```bash
claude mcp add ghostize -- npx -y @ghostize/mcp
```

Add it to Codex:

```bash
codex mcp add ghostize -- npx -y @ghostize/mcp
```

Add it to Cursor in `.cursor/mcp.json`:

```json
{
  "mcpServers": {
    "ghostize": {
      "command": "npx",
      "args": ["-y", "@ghostize/mcp"]
    }
  }
}
```

## Use the scripts directly

You do not need an agent to run them:

```bash
python3 plugins/fact-lock/skills/fact-lock/scripts/fact_lock.py \
  --original draft.md --rewritten final.md

python3 plugins/watermark-scrub/skills/watermark-scrub/scripts/watermark_scrub.py \
  --check final.md

python3 plugins/ghostize-lint/skills/ghostize-lint/scripts/ghostize_lint.py \
  final.md --max-warnings 5
```

All three support `--json` and use the same exit codes:

| Code | Meaning |
| --- | --- |
| `0` | Passed, or cleaning finished |
| `1` | The check found problems |
| `2` | Bad arguments or unreadable input |

## What "local" means here

- The Python scripts make no network calls and collect no telemetry.
- Your coding agent is a different matter. If it reads your draft, that text goes to whichever model provider the agent uses. For confidential text, run the scripts yourself in a terminal.
- The MCP server and the Ghostize website are separate from these scripts. Review how they handle data before sending them sensitive text.

## What these tools cannot do

- `fact-lock` checks that facts survived a rewrite. It does not check that they were true.
- `watermark-scrub` removes invisible characters. It does not detect or remove statistical watermarks carried by word choice.
- `ghostize-lint` thresholds are editorial defaults. They do not tell you who wrote a text or predict a detector score.
- None of these tools guarantees a result from any AI detector.

## Development

```bash
find plugins -type d -name tests -exec python3 -m unittest discover -s {} \;
```

Bug reports are most useful with a short, non-confidential sample that reproduces the problem.

## License

[MIT](LICENSE)
