# @ghostize/mcp

An MCP server for checking and cleaning drafts. It has three tools that run on your device, plus an optional online rewriting tool that appears only when you set an API key. It has no runtime dependencies and needs Node.js 20 or later.

## Tools

| Tool | Runs | What it does |
| --- | --- | --- |
| `scan_ai_risk` | Offline | Measures sentence-length variation, vocabulary variety and English stock phrases. Gives reasons for each flagged sentence. |
| `verify_fact_lock` | Offline | Compares an original and a rewrite. Lists numbers, percentages, currency amounts, dates, quotes and citations that went missing or were added. |
| `strip_watermarks` | Offline | Removes invisible Unicode characters and normalizes unusual spaces. |
| `humanize_text` | **Online** | Sends text to the Ghostize API for rewriting. Listed only when `GHOSTIZE_API_KEY` is set. |

All tools accept an optional `locale`, such as `en` or `fr`.

## Network use

Without `GHOSTIZE_API_KEY`, the server makes no network requests.

With the key set, only `humanize_text` uses the network. Each call sends a `POST` request to `https://api.ghostize.com/v1/humanize` with:

- the text you pass in
- the `locale`, if you give one
- your API key, as a Bearer token

The other three tools stay offline whether or not a key is set.

## Setup

The examples below run the package from npm. To run it from source instead, see [Build from source](#build-from-source).

### Claude Code

Offline tools only:

```bash
claude mcp add --transport stdio ghostize -- npx -y @ghostize/mcp
```

With online rewriting:

```bash
claude mcp add --env GHOSTIZE_API_KEY=your_key --transport stdio ghostize -- npx -y @ghostize/mcp
```

### Cursor

Add this to `~/.cursor/mcp.json`, or to `.cursor/mcp.json` in a project:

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

### Claude Desktop

Open **Settings → Developer → Edit Config**, add the same block, and restart the app. The file is `claude_desktop_config.json`, stored in:

- macOS: `~/Library/Application Support/Claude/`
- Windows: `%APPDATA%\Claude\`

### Add an API key in Cursor or Claude Desktop

Add an `env` entry to enable `humanize_text`:

```json
{
  "mcpServers": {
    "ghostize": {
      "command": "npx",
      "args": ["-y", "@ghostize/mcp"],
      "env": {
        "GHOSTIZE_API_KEY": "your_key"
      }
    }
  }
}
```

Do not commit a config file that contains your key.

## What the results mean

**`scan_ai_risk`** is an editing aid. Its thresholds are set by hand. It does not predict the score of any AI detector, and it cannot show who wrote a text. A risk level needs at least 5 sentences and 50 words. Stock phrases are checked in English only.

- `burstinessCv` is the standard deviation of sentence length divided by the mean. Lower values mean more even sentences.
- `movingTtr` is the average share of distinct words across 50-word windows. Lower values mean more repetition.

**`verify_fact_lock`** compares values, not meaning. It treats `March 5, 2024` and `2024-03-05` as the same date, and `$5M` and `$5 million` as the same amount. It does not catch:

- two figures swapped between subjects
- a repeated value that was dropped once
- changed names
- numbers written as words

**`strip_watermarks`** handles invisible characters only. It does not affect watermarks carried by word choice. It keeps:

- emoji sequences, such as family and profession emoji
- joiners needed by scripts such as Persian and Hindi
- direction marks in right-to-left text
- French no-break, thin and narrow spaces, when `locale` is `fr`

## Build from source

```bash
npm install
npm run typecheck
npm run build
```

Then use `node` as the command and the absolute path to `dist/index.js` as its argument:

```bash
claude mcp add --transport stdio ghostize -- node /absolute/path/to/packages/ghostize-mcp/dist/index.js
```

More at [ghostize.com](https://ghostize.com).
