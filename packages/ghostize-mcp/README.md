# @ghostize/mcp

A local MCP server that compares facts after edits, removes hidden Unicode characters, and checks citations. It has 10 read-only tools, makes no network calls and has no runtime dependencies. Needs Node.js 20 or later.

> **Status, 2026-12-26:** not on npm yet. The `npx` commands below work once `@ghostize/mcp@0.2.0` is published. Until then, [build it from source](#build-from-source).

## Setup

```bash
claude mcp add --transport stdio ghostize -- npx -y @ghostize/mcp@0.2.0
codex mcp add ghostize -- npx -y @ghostize/mcp@0.2.0
```

For Cursor, Claude Desktop and other clients:

```json
{
  "mcpServers": {
    "ghostize": {
      "command": "npx",
      "args": ["-y", "@ghostize/mcp@0.2.0"]
    }
  }
}
```

## Tools

| Tool | What it does |
| --- | --- |
| `compare_facts` | Lists numbers, units, dates, citations and quotations that an edit dropped, altered or added |
| `list_protected_facts` | Lists the facts in a text before you edit it |
| `clean_hidden_characters` | Removes invisible characters and replaces unusual spaces |
| `analyze_writing_rhythm` | Measures sentence length, variation and stock phrases in English prose |
| `check_citations` | Matches in-text citations with the reference list |
| `lint_ieee_references` | Checks `[n]` order, gaps, duplicates and missing fields |
| `format_chicago_references` | Builds Chicago notes and a bibliography, or author-date citations |
| `convert_cse_references` | Converts between the three CSE citation systems |
| `migrate_apa6_to_apa7` | Applies APA 7 changes to an APA 6 reference list |
| `calculate_false_positives` | Estimates how many AI-detector flags land on human writing, from rates you enter |

Each call accepts up to 40,000 characters across all text inputs.

**Resources:** `ghostize://corpus/academic-factlock`, `ghostize://docs/result-contract`, `ghostize://docs/limitations`

**Prompts:** `check_rewrite`, `review_references`

## What the results mean

- `compare_facts` checks that facts were kept, not that they are true. It does not notice two values swapped between subjects, changed names, or numbers written as words.
- `clean_hidden_characters` does not detect or change watermarks carried by word choice. It keeps emoji sequences and the joiners and direction marks some scripts need.
- `analyze_writing_rhythm` is an editing aid. It cannot show who or what wrote a text.
- The reference tools report missing data. They never invent it.

## Protocol versions

Serves MCP `2026-07-28`, and falls back to `initialize` for `2025-11-25`, `2025-06-18` and `2025-03-26`.

## Build from source

```bash
git clone https://github.com/ghostize-labs/skills.git ghostize-skills
cd ghostize-skills/packages/ghostize-mcp
npm ci && npm test
claude mcp add --transport stdio ghostize -- node "$PWD/dist/index.js"
```

[MIT license](LICENSE) · [ghostize.com](https://ghostize.com)
