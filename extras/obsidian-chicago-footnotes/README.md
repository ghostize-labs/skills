# Chicago & Turabian Footnote Triad

This Obsidian plugin formats the three parts of a Chicago notes-bibliography citation:

1. A full note the first time you cite a source
2. A short note each time after that
3. A bibliography entry

If you move a paragraph, run the command again. The plugin works out again which note comes first.

It works offline, with no network requests and no dependencies.

## Install

### Manually

1. Create the folder `<your vault>/.obsidian/plugins/ghostize-chicago-footnotes/`.
2. Copy `main.js` and `manifest.json` into it.
3. In Obsidian, open **Settings → Community plugins**, reload the list, and turn on the plugin.

### With BRAT

BRAT installs from GitHub releases. It needs a release with `main.js` and `manifest.json` attached as assets.

1. Check that [the repository](https://github.com/ghostize-labs/skills/releases) has a release with both files. If it does not, install manually.
2. In BRAT, choose **Add beta plugin** and enter `ghostize-labs/skills`.

## Use

Add your sources to the note as a JSON code block. Then write each footnote as `@id, page`:

````markdown
The argument starts here.[^a] It returns later.[^b]

[^a]: @smith2020, 45
[^b]: @smith2020, 112–13

```chicago-sources
[
  {
    "id": "smith2020",
    "type": "book",
    "authors": [{ "given": "Jane", "family": "Smith" }],
    "title": "An Example Book: With a Subtitle",
    "place": "Chicago",
    "publisher": "Example Press",
    "year": 2020
  }
]
```
````

Run **Convert footnotes to Chicago Triad (Full -> Short -> Bibliography)** from the command palette. The notes become:

```text
1. Jane Smith, An Example Book: With a Subtitle (Chicago: Example Press, 2020), 45.
2. Smith, Example Book, 112–13.
```

Each converted note ends with a hidden comment such as `%%@smith2020, 45%%`. To change a page number, edit it in that comment and run the command again. Changes to the visible text of a converted note are overwritten.

## Source fields

| Type | Required | Optional |
| --- | --- | --- |
| `book` | `title` | `authors`, `place`, `publisher`, `year` |
| `article` | `title`, `containerTitle` | `authors`, `volume`, `issue`, `year`, `pages` |
| `chapter` | `title`, `containerTitle` | `authors`, `editors`, `place`, `publisher`, `year`, `pages` |
| `website` | `title` | `authors`, `containerTitle`, `date` or `year` |

Every source needs an `id` and a `type`. All types accept `shortTitle`, `doi`, and `url`. For an organization, use `{ "literal": "Organization Name" }` as the author.

## What to expect

- Formatting follows Chicago 17th edition and Turabian 9th edition. "Ibid." is not used.
- Footnotes without an `@id` keep their text and are renumbered with the rest.
- Without a `shortTitle`, the short title is the main title without its subtitle or a leading "A", "An", or "The".
- Footnote definitions move to the end of the note, above the bibliography.
- Inline footnotes such as `^[text]` are not changed.
- If a footnote is defined twice or contains another footnote, nothing is changed and you see a message.

Check the result against your department's style guide before you submit.

## Use it in the browser

The [Chicago and Turabian footnote tool](https://ghostize.com/tools/chicago-turabian-footnotes) runs without Obsidian.

## License

MIT
