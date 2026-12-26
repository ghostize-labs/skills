# Ghostize Skills

Five open-source agent skills for checking text before you publish it, plus an MCP server and a command-line tool that run the same checks. Everything runs locally.

| Skill | What it does |
| --- | --- |
| `fact-lock` | Compares an original with its rewrite and fails if a number, date, currency, quote, link or citation changed. |
| `watermark-scrub` | Finds and cleans invisible Unicode characters while keeping emoji, joiner-dependent scripts and French spacing intact. |
| `ghostize-lint` | Flags uniform sentence rhythm, repetitive vocabulary and stock AI phrases. |
| `detector-readiness-audit` | Walks through a short pre-publish checklist. It includes the scripts it needs. |
| `citation-lint` | Matches citations with the reference list, and checks APA 7, IEEE, Chicago and CSE references. Needs Node.js 20+. |

The other four skills need only Python 3.10 or later.

Made by [Ghostize](https://ghostize.com). Integration docs are at [ghostize.com/developers](https://ghostize.com/developers).

## What works today

Status checked 2026-12-26.

| Surface | Status | How to use it |
| --- | --- | --- |
| Skills | **Live** | Install below. They run locally and need no key. |
| Browser tools | **Live** | [Fact diff](https://ghostize.com/tools/fact-diff), [hidden character checker](https://ghostize.com/tools/chatgpt-watermark-remover), [citation checker](https://ghostize.com/tools/citation-checker) |
| Local MCP server | **Live from source** | [Build it from this repository](#mcp-server). The npm package is not published yet. |
| Remote MCP | Coming soon, not live yet | Will be at `https://ghostize.com/mcp`: 10 read-only checks, no key. |
| `ghostize` CLI | **Live from source** | [Build it from this repository](#command-line-tool). The npm package is not published yet. |
| Rewrite API, `POST /v1/humanize` | Private beta, not publicly live | There is no public endpoint to call yet. |

## Install

### Any agent

```bash
npx skills add ghostize-labs/skills --list
npx skills add ghostize-labs/skills --skill fact-lock
```

Each skill works on its own.

### Claude Code

```text
/plugin marketplace add ghostize-labs/skills
/plugin install fact-lock@ghostize-skills
/plugin install watermark-scrub@ghostize-skills
/plugin install ghostize-lint@ghostize-skills
/plugin install detector-readiness-audit@ghostize-skills
```

### Cursor

From your project root:

```bash
git clone https://github.com/ghostize-labs/skills.git /tmp/ghostize-skills
mkdir -p .cursor/skills
cp -R /tmp/ghostize-skills/skills/* .cursor/skills/
```

### Codex

From your project root:

```bash
git clone https://github.com/ghostize-labs/skills.git /tmp/ghostize-skills
mkdir -p .agents/skills
cp -R /tmp/ghostize-skills/skills/* .agents/skills/
```

### SkillsMP

Search for `ghostize` on [SkillsMP](https://skillsmp.com). If a skill is not indexed yet, copy its folder from `skills/<name>/` into your agent's skills directory.

### MCP server

The local MCP server needs Node.js 20 or later. It is not on npm yet, so build it from this repository:

```bash
git clone https://github.com/ghostize-labs/skills.git ghostize-skills
cd ghostize-skills/packages/ghostize-mcp
npm ci && npm run build
```

Then, from the same folder, add it to Claude Code or Codex:

```bash
claude mcp add --transport stdio ghostize -- node "$PWD/dist/index.js"
codex mcp add ghostize -- node "$PWD/dist/index.js"
```

For Cursor, add it to `.cursor/mcp.json` with the absolute path:

```json
{
  "mcpServers": {
    "ghostize": {
      "command": "node",
      "args": ["/absolute/path/to/ghostize-skills/packages/ghostize-mcp/dist/index.js"]
    }
  }
}
```

The remote server at `https://ghostize.com/mcp` is not live yet. Do not add that address to a client until the table above says so.

### Command-line tool

The `ghostize` command also needs Node.js 20 or later and a build from source for now:

```bash
cd ghostize-skills/packages/ghostize-cli
npm ci && npm run build
node dist/cli.js doctor
```

See [its README](packages/ghostize-cli/README.md) for all commands, the JSON format and exit codes.

## Use the scripts directly

You do not need an agent to run them:

```bash
python3 skills/fact-lock/scripts/fact_lock.py \
  --original draft.md --rewritten final.md

python3 skills/watermark-scrub/scripts/watermark_scrub.py \
  --check final.md

python3 skills/ghostize-lint/scripts/ghostize_lint.py \
  final.md --max-warnings 5
```

All three support `--json` and use the same exit codes:

| Code | Meaning |
| --- | --- |
| `0` | Passed, or cleaning finished |
| `1` | The check found problems |
| `2` | Bad arguments or unreadable input |

## What "local" means here

- The skill scripts, the CLI and the local MCP server make no network calls and collect no telemetry.
- Your coding agent is a different matter. If it reads your draft, that text goes to whichever model provider the agent uses. For confidential text, run the scripts yourself in a terminal.
- The Ghostize website is separate. Review how it handles data before sending it sensitive text.

## What these tools cannot do

- `fact-lock` checks that facts survived a rewrite. It does not check that they were true.
- `watermark-scrub` removes invisible characters. It does not detect or remove statistical watermarks carried by word choice.
- `ghostize-lint` thresholds are editorial defaults. They do not tell you who wrote a text or predict a detector score.
- None of these tools guarantees a result from any AI detector.

## Development

`skills/` is the source for the copies in `plugins/*/skills/`. `packages/core/src/` is generated and checked against SHA-256 hashes, so do not edit either copy by hand.

```bash
node scripts/sync-skills.mjs            # after editing skills/
node --test scripts/check-release.mjs   # versions, manifests and hashes
python3 scripts/test_parity.py          # Python scripts against the shared test cases
(cd packages/ghostize-mcp && npm ci && npm test)
(cd packages/ghostize-cli && npm ci && npm test)
```

Bug reports are most useful with a short, non-confidential sample that reproduces the problem.

## Packages, Extensions & Open Protocols

| Path | Description | Browser Companion |
| --- | --- | --- |
| `packages/ghostize-cli/` | `ghostize` command: 7 subcommands, JSON output (build from source; not on npm yet) | [ghostize.com/developers](https://ghostize.com/developers) |
| `packages/ghostize-mcp/` | Zero-dep stdio MCP server with 10 read-only tools (build from source; not on npm yet) | [ghostize.com/developers](https://ghostize.com/developers) |
| `packages/detector-adapter/` | Unified BYO-key API adapter for Pangram, GPTZero, Copyleaks & Originality (build from source; not on npm yet) | [ghostize.com/developers/ai-detection-api](https://ghostize.com/developers/ai-detection-api) |
| `extras/chrome-extension/` | MV3 Chrome extension (`activeTab` + `scripting`, 100% local) | [ghostize.com/tools/chatgpt-watermark-remover](https://ghostize.com/tools/chatgpt-watermark-remover) |
| `extras/vscode-ieee-linter/` | VS Code `.bib` & `.tex` IEEE `[n]` citation order & missing-field linter | [ghostize.com/tools/ieee-citation-generator](https://ghostize.com/tools/ieee-citation-generator) |
| `extras/obsidian-chicago-footnotes/` | Obsidian plugin converting `[^1]` notes to Chicago/Turabian full→short triads | [ghostize.com/tools/chicago-turabian-footnotes](https://ghostize.com/tools/chicago-turabian-footnotes) |
| `extras/google-docs-cleaner.gs` | `@OnlyCurrentDoc` Apps Script preserving formatting, emojis & RTL | [ghostize.com/tools/chatgpt-watermark-remover](https://ghostize.com/tools/chatgpt-watermark-remover) |
| `benchmarks/detector-disagreement/` | Pre-registered 60-text × 4-detector open protocol, JSON Schema & Cohen's kappa analyzer | [ghostize.com/eval/detector-disagreement](https://ghostize.com/eval/detector-disagreement) |

## License

[MIT](LICENSE)
