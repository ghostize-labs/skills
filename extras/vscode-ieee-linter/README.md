# IEEE BibTeX & Citation Linter

Checks IEEE citations in `.tex` and `.bib` files as you type. Findings appear in the Problems panel.

**Offline by design.** The extension makes no network requests, collects no telemetry, and has no runtime dependencies. Your manuscript stays on your machine.

## Checks

| Code | File | Finding |
| --- | --- | --- |
| `citation-order` | `.tex` | Literal `[n]` citations that do not first appear as 1, 2, 3, and so on |
| `citation-order` | `.tex` | `\cite{...}` order that differs from a manual `thebibliography` |
| `duplicate-key` | both | A citation key defined twice (case-insensitive in `.bib`) |
| `duplicate-doi` | `.bib` | The same DOI on two entries |
| `missing-field` | `.bib` | No `author`, `title`, or `year` |
| `uncited` | both | A reference that is never cited |
| `syntax` | `.bib` | Unclosed entries, missing commas, and malformed fields |

Some entries satisfy a required field in another way:

- `date` counts as `year`.
- `editor` counts as `author` for books and proceedings.
- `organization` or `institution` counts as `author` for reports, manuals, standards, and web pages.
- Entries with `crossref` or `xdata` are not checked for missing fields.

## Install

Build and install the package from this folder:

```bash
npx @vscode/vsce package
code --install-extension ghostize-ieee-linter-0.1.0.vsix
```

## Use

Open a `.tex` or `.bib` file. To run the checks on demand, open the Command Palette and choose **IEEE Citations: Lint Active File**. A short summary appears in the status bar.

## Limits

- `\cite` order is not compared with `.bib` order, because `IEEEtran.bst` sorts references by first citation.
- Citation order is checked one file at a time. A chapter pulled in with `\input` that starts at `[12]` will be flagged.
- The `.bib` uncited check reads every `.tex` file in the workspace. It is skipped if there are none, if there are more than 500, if one cannot be read, or if one contains `\nocite{*}`.

## Use the linter from Node

The lint functions load without VS Code:

```js
const { lintBibTexSource, lintLatexSource } = require("./extension.js");

lintBibTexSource("@article{a, title={T}, year={2024}}");
// One "missing-field" finding for "author"
```

## Format a reference

To create an IEEE reference in the browser, use the [IEEE citation generator](https://ghostize.com/tools/ieee-citation-generator).

## License

MIT
