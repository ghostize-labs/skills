"use strict";

// The `obsidian` module only exists inside the app. The pure helpers below
// must also load under plain Node for unit tests.
let obsidian;
try {
  obsidian = require("obsidian");
} catch {
  obsidian = { Plugin: class {}, Notice: class {} };
}
const { Plugin, Notice } = obsidian;

const SOURCES_LANGUAGE = "chicago-sources";
const BIBLIOGRAPHY_START = "%%ghostize-bibliography:start%%";
const BIBLIOGRAPHY_END = "%%ghostize-bibliography:end%%";
const BIBLIOGRAPHY_BLOCK =
  /\n*%%ghostize-bibliography:start%%[\s\S]*?%%ghostize-bibliography:end%%/g;
const FENCE = /^ {0,3}(`{3,}|~{3,})/;
const DEFINITION = /^\[\^([^\]\s]+)\]:[ \t]?(.*)$/;
const INDENTED = /^(?: {4}|\t)/;
const SOURCE_TYPES = new Set(["book", "article", "chapter", "website"]);

// ---------------------------------------------------------------------------
// Chicago formatting (17th edition / Turabian 9th edition)
// ---------------------------------------------------------------------------

function joinSeries(names) {
  if (names.length < 2) return names.join("");
  if (names.length === 2) return `${names[0]} and ${names[1]}`;
  return `${names.slice(0, -1).join(", ")}, and ${names[names.length - 1]}`;
}

function naturalName(person) {
  return (
    person.literal || [person.given, person.family].filter(Boolean).join(" ")
  );
}

function invertedName(person) {
  return (
    person.literal || [person.family, person.given].filter(Boolean).join(", ")
  );
}

function noteNames(people, format) {
  if (people.length > 3) return `${format(people[0])} et al.`;
  return joinSeries(people.map(format));
}

function bibliographyNames(people) {
  if (people.length === 0) return "";
  const names = people.map((person, index) =>
    index === 0 ? invertedName(person) : naturalName(person),
  );
  if (names.length > 10) return `${names.slice(0, 7).join(", ")}, et al.`;
  if (names.length === 1) return names[0];
  // The inverted first name already has a comma, so one also precedes "and".
  return `${names.slice(0, -1).join(", ")}, and ${names[names.length - 1]}`;
}

function sentence(text) {
  return /[.?!][*\u201d]?$/.test(text) ? text : `${text}.`;
}

function commaJoin(parts) {
  return parts.filter(Boolean).join(", ");
}

function people(source, field) {
  return Array.isArray(source[field]) ? source[field] : [];
}

function sourceUrl(source) {
  if (source.doi) {
    const doi = String(source.doi).replace(
      /^(?:https?:\/\/(?:dx\.)?doi\.org\/|doi:\s*)/i,
      "",
    );
    return `https://doi.org/${doi}`;
  }
  return source.url || "";
}

function publicationFacts(source) {
  const imprint = [source.place, source.publisher].filter(Boolean).join(": ");
  return commaJoin([imprint, source.year]);
}

function journalIssue(source) {
  const volume = source.volume ? ` ${source.volume}` : "";
  const issue = source.issue ? `, no. ${source.issue}` : "";
  const year = source.year ? ` (${source.year})` : "";
  return `*${source.containerTitle}*${volume}${issue}${year}`;
}

function formatFullNote(source, locator) {
  const authors = noteNames(people(source, "authors"), naturalName);
  const facts = publicationFacts(source);
  const imprint = facts ? ` (${facts})` : "";
  const quoted = `\u201c${source.title},\u201d`;
  const lead = authors ? `${authors}, ` : "";

  switch (source.type) {
    case "book":
      return sentence(
        commaJoin([
          `${lead}*${source.title}*${imprint}`,
          locator,
          sourceUrl(source),
        ]),
      );
    case "article": {
      const page = locator ? `: ${locator}` : "";
      return sentence(
        commaJoin([
          `${lead}${quoted} ${journalIssue(source)}${page}`,
          sourceUrl(source),
        ]),
      );
    }
    case "chapter": {
      const editors = noteNames(people(source, "editors"), naturalName);
      const edited = editors ? `, ed. ${editors}` : "";
      return sentence(
        commaJoin([
          `${lead}${quoted} in *${source.containerTitle}*${edited}${imprint}`,
          locator,
          sourceUrl(source),
        ]),
      );
    }
    default:
      return sentence(
        `${lead}${quoted} ${commaJoin([
          source.containerTitle,
          source.date || source.year,
          locator,
          sourceUrl(source),
        ])}`.trimEnd(),
      );
  }
}

function shortTitle(source) {
  if (source.shortTitle) return source.shortTitle;
  const main = source.title.split(/:\s/)[0];
  return main.replace(/^(?:a|an|the)\s+/i, "");
}

function formatShortNote(source, locator) {
  const authors = noteNames(
    people(source, "authors"),
    (person) => person.literal || person.family || person.given || "",
  );
  const lead = authors ? `${authors}, ` : "";
  const title = shortTitle(source);
  if (source.type === "book") {
    return sentence(commaJoin([`${lead}*${title}*`, locator]));
  }
  return locator
    ? sentence(`${lead}\u201c${title},\u201d ${locator}`)
    : `${lead}\u201c${sentence(title)}\u201d`;
}

function formatBibliographyEntry(source) {
  const names = bibliographyNames(people(source, "authors"));
  const facts = publicationFacts(source);
  const quoted = `\u201c${sentence(source.title)}\u201d`;
  const parts = names ? [sentence(names)] : [];

  switch (source.type) {
    case "book":
      parts.push(sentence(`*${source.title}*`));
      if (facts) parts.push(sentence(facts));
      break;
    case "article": {
      const pages = source.pages ? `: ${source.pages}` : "";
      parts.push(quoted, sentence(`${journalIssue(source)}${pages}`));
      break;
    }
    case "chapter": {
      const editors = joinSeries(people(source, "editors").map(naturalName));
      parts.push(
        quoted,
        sentence(
          commaJoin([
            `In *${source.containerTitle}*`,
            editors && `edited by ${editors}`,
            source.pages,
          ]),
        ),
      );
      if (facts) parts.push(sentence(facts));
      break;
    }
    default: {
      const date = source.date || source.year;
      parts.push(quoted);
      if (source.containerTitle) parts.push(sentence(source.containerTitle));
      if (date) parts.push(sentence(String(date)));
    }
  }
  const url = sourceUrl(source);
  if (url) parts.push(sentence(url));
  return parts.join(" ");
}

// ---------------------------------------------------------------------------
// Footnote sequencing
// ---------------------------------------------------------------------------

function indexSources(sources, warnings) {
  const list = Array.isArray(sources)
    ? sources
    : Object.entries(sources || {}).map(([id, source]) => ({ id, ...source }));
  const index = new Map();
  for (const source of list) {
    const id = source && source.id;
    if (typeof id !== "string" || !/^[\w:-]+$/.test(id)) {
      warnings.push(
        "A source was skipped: its id must use only letters, digits, _, : or -.",
      );
    } else if (index.has(id)) {
      warnings.push(`Source "${id}" is defined twice; the first one is used.`);
    } else if (!SOURCE_TYPES.has(source.type)) {
      warnings.push(
        `Source "${id}" was skipped: type must be book, article, chapter or website.`,
      );
    } else if (typeof source.title !== "string" || !source.title.trim()) {
      warnings.push(`Source "${id}" was skipped: it has no title.`);
    } else if (
      (source.type === "article" || source.type === "chapter") &&
      !source.containerTitle
    ) {
      warnings.push(
        `Source "${id}" was skipped: ${source.type} needs a containerTitle.`,
      );
    } else {
      index.set(id, source);
    }
  }
  return index;
}

/** Separates footnote definitions from body lines, ignoring fenced code. */
function splitMarkdown(markdown) {
  const lines = markdown.split("\n");
  const body = [];
  const definitions = new Map();
  const duplicates = [];
  let fence;

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const marker = FENCE.exec(line);
    if (fence) {
      body.push({ text: line, code: true });
      if (
        marker &&
        marker[1][0] === fence[0] &&
        marker[1].length >= fence.length &&
        line.trim() === marker[1]
      ) {
        fence = undefined;
      }
      continue;
    }
    if (marker) {
      fence = marker[1];
      body.push({ text: line, code: true });
      continue;
    }
    const definition = DEFINITION.exec(line);
    if (!definition) {
      body.push({ text: line, code: false });
      continue;
    }

    // Indented lines, with any blank lines before them, continue the note.
    const content = [definition[2]];
    let next = i + 1;
    for (;;) {
      let candidate = next;
      while (candidate < lines.length && lines[candidate].trim() === "") {
        candidate += 1;
      }
      if (candidate >= lines.length || !INDENTED.test(lines[candidate])) break;
      content.push(...lines.slice(next, candidate + 1));
      next = candidate + 1;
    }
    i = next - 1;

    if (definitions.has(definition[1])) duplicates.push(definition[1]);
    else definitions.set(definition[1], content.join("\n"));
  }
  return { body, definitions, duplicates };
}

/**
 * Reads `@id, locator`, either as the whole note or from the hidden comment
 * that a previous conversion left behind.
 */
function parseSourceReference(text) {
  const match =
    /%%@([\w:-]+)(?:,\s*([^%]+?))?\s*%%\s*$/.exec(text) ||
    /^\s*@([\w:-]+)(?:,\s*([^%\n]+?))?\.?\s*$/.exec(text);
  return match ? { id: match[1], locator: match[2] || "" } : undefined;
}

/**
 * Rewrites source footnotes in order of appearance: the first note for a
 * source is full, later ones are short, and cited sources form a bibliography.
 * Pure and repeatable: run it again after moving paragraphs to re-sequence.
 *
 * @param {string} markdown
 * @param {Array<object>|Record<string, object>} sources
 * @returns {{ markdown: string,
 *   notes: Array<{label: string, sourceId: string, form: "full"|"short", text: string}>,
 *   bibliography: string[], warnings: string[] }}
 */
function sequenceChicagoNotes(markdown, sources) {
  const warnings = [];
  const sourceIndex = indexSources(sources, warnings);
  const input = markdown
    .replace(/\r\n/g, "\n")
    .replace(BIBLIOGRAPHY_BLOCK, "");
  const { body, definitions, duplicates } = splitMarkdown(input);

  // These cases cannot be renumbered safely, so leave the text untouched.
  const nested = [...definitions].filter(([, text]) =>
    /\[\^[^\]\s]+\]/.test(text),
  );
  if (duplicates.length > 0 || nested.length > 0) {
    for (const label of duplicates) {
      warnings.push(
        `Nothing was changed: footnote [^${label}] is defined twice.`,
      );
    }
    for (const [label] of nested) {
      warnings.push(
        `Nothing was changed: footnote [^${label}] contains another footnote.`,
      );
    }
    return { markdown, notes: [], bibliography: [], warnings };
  }

  const referencePattern = /(`+)[^`]*\1|\[\^([^\]\s]+)\]/g;

  // References without a definition keep their label, so no new note may use it.
  const reserved = new Set();
  for (const line of body) {
    if (line.code) continue;
    for (const match of line.text.matchAll(referencePattern)) {
      if (match[2] && !definitions.has(match[2])) reserved.add(match[2]);
    }
  }
  for (const label of reserved) {
    warnings.push(`Footnote [^${label}] has no definition.`);
  }

  let counter = 0;
  const nextLabel = () => {
    do counter += 1;
    while (reserved.has(String(counter)));
    return String(counter);
  };

  const notes = [];
  const output = [];
  const plainLabels = new Map();
  const usedLabels = new Set();
  const citedIds = new Set();
  const unknownIds = new Set();

  const place = (oldLabel) => {
    const text = definitions.get(oldLabel);
    usedLabels.add(oldLabel);
    const reference = parseSourceReference(text);
    const source = reference && sourceIndex.get(reference.id);

    if (!source) {
      if (reference) unknownIds.add(reference.id);
      if (!plainLabels.has(oldLabel)) {
        const label = nextLabel();
        plainLabels.set(oldLabel, label);
        output.push(`[^${label}]: ${text}`);
      }
      return plainLabels.get(oldLabel);
    }

    // Each citation needs its own note, even when a label is reused.
    const label = nextLabel();
    const form = citedIds.has(reference.id) ? "short" : "full";
    citedIds.add(reference.id);
    const formatted =
      form === "full"
        ? formatFullNote(source, reference.locator)
        : formatShortNote(source, reference.locator);
    notes.push({ label, sourceId: reference.id, form, text: formatted });
    const origin = commaJoin([`@${reference.id}`, reference.locator]);
    output.push(`[^${label}]: ${formatted} %%${origin}%%`);
    return label;
  };

  const bodyText = body
    .map((line) =>
      line.code
        ? line.text
        : line.text.replace(referencePattern, (match, _ticks, label) =>
            label && definitions.has(label) ? `[^${place(label)}]` : match,
          ),
    )
    .join("\n")
    .trimEnd();

  for (const id of unknownIds) {
    warnings.push(`Source "${id}" was not found; its notes were left as they are.`);
  }
  for (const [label, text] of definitions) {
    if (usedLabels.has(label)) continue;
    const newLabel = nextLabel();
    output.push(`[^${newLabel}]: ${text}`);
    warnings.push(
      `Footnote [^${label}] is never referenced; it was kept as [^${newLabel}].`,
    );
  }

  const sortKey = (source) => {
    const first = people(source, "authors")[0];
    const title = source.title.replace(/^(?:a|an|the)\s+/i, "");
    return first ? `${invertedName(first)} ${title}` : title;
  };
  const bibliography = [...citedIds]
    .map((id) => sourceIndex.get(id))
    .sort((a, b) => sortKey(a).localeCompare(sortKey(b), "en"))
    .map(formatBibliographyEntry);

  const sections = [bodyText];
  if (output.length > 0) sections.push(output.join("\n"));
  if (bibliography.length > 0) {
    sections.push(
      [
        BIBLIOGRAPHY_START,
        "## Bibliography",
        ...bibliography,
        BIBLIOGRAPHY_END,
      ].join("\n\n"),
    );
  }
  return {
    markdown: `${sections.filter(Boolean).join("\n\n")}\n`,
    notes,
    bibliography,
    warnings,
  };
}

/** Reads the JSON in the note's `chicago-sources` block, if there is one. */
function extractSources(markdown) {
  const match = /^```chicago-sources[ \t]*\r?\n([\s\S]*?)^```[ \t]*$/m.exec(
    markdown,
  );
  return match ? JSON.parse(match[1]) : undefined;
}

// ---------------------------------------------------------------------------
// Obsidian integration
// ---------------------------------------------------------------------------

class ChicagoFootnotePlugin extends Plugin {
  onload() {
    this.addCommand({
      id: "convert-footnotes-to-chicago-triad",
      name: "Convert footnotes to Chicago Triad (Full -> Short -> Bibliography)",
      editorCallback: (editor) => this.convert(editor),
    });

    // Show a one-line summary instead of raw JSON in reading view.
    this.registerMarkdownCodeBlockProcessor(SOURCES_LANGUAGE, (text, element) => {
      let summary = "Chicago sources: the JSON is not valid";
      try {
        const count = Object.keys(JSON.parse(text)).length;
        summary = `Chicago sources: ${count}`;
      } catch {
        // Keep the message above.
      }
      element.createEl("small", { text: summary });
    });
  }

  convert(editor) {
    const original = editor.getValue();
    let sources;
    try {
      sources = extractSources(original);
    } catch (error) {
      new Notice(
        `The ${SOURCES_LANGUAGE} block is not valid JSON: ${error.message}`,
        8000,
      );
      return;
    }
    if (!sources) {
      new Notice(
        `Add a ${SOURCES_LANGUAGE} code block with your sources first.`,
        8000,
      );
      return;
    }

    const result = sequenceChicagoNotes(original, sources);
    if (result.markdown !== original) {
      const cursor = editor.getCursor();
      editor.setValue(result.markdown);
      editor.setCursor(cursor);
    }
    const count = result.notes.length;
    const lines = [
      `${count} Chicago ${count === 1 ? "note" : "notes"}, ${result.bibliography.length} in the bibliography.`,
      ...result.warnings,
    ];
    new Notice(lines.join("\n"), result.warnings.length > 0 ? 10000 : 4000);
  }
}

module.exports = ChicagoFootnotePlugin;
module.exports.default = ChicagoFootnotePlugin;
module.exports.sequenceChicagoNotes = sequenceChicagoNotes;
module.exports.extractSources = extractSources;
