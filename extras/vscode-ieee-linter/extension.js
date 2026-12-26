"use strict";

// The `vscode` module only exists inside the editor. The pure lint functions
// below must also load under plain Node for unit tests.
let vscode;
try {
  vscode = require("vscode");
} catch {
  vscode = undefined;
}

const NON_REFERENCE_BLOCKS = new Set(["comment", "string", "preamble"]);
const FIELD_CHECK_EXEMPT = new Set(["ieeetranbstctl", "set", "xdata"]);
const EDITOR_AS_AUTHOR = new Set([
  "book",
  "inbook",
  "collection",
  "mvbook",
  "mvcollection",
  "proceedings",
]);
const ORGANIZATION_AS_AUTHOR = new Set([
  "manual",
  "misc",
  "online",
  "electronic",
  "standard",
  "techreport",
  "report",
]);
const MAX_TEX_FILES = 500;
const DEBOUNCE_MS = 400;

// ---------------------------------------------------------------------------
// BibTeX parsing
// ---------------------------------------------------------------------------

function skipWhitespace(source, pos) {
  while (pos < source.length && /\s/.test(source[pos])) pos += 1;
  return pos;
}

/** Returns the offset just past `close` at brace depth 0, or -1. */
function findBlockEnd(source, pos, close) {
  let depth = 0;
  for (let i = pos; i < source.length; i += 1) {
    const ch = source[i];
    if (ch === close && depth === 0) return i + 1;
    if (ch === "{") depth += 1;
    else if (ch === "}") depth -= 1;
  }
  return -1;
}

/** Parses `{..}`, `"..."` or bare values, including `#` concatenation. */
function parseValue(source, start) {
  const parts = [];
  let pos = start;
  for (;;) {
    pos = skipWhitespace(source, pos);
    const ch = source[pos];
    if (ch === "{" || ch === '"') {
      const end = findBlockEnd(source, pos + 1, ch === "{" ? "}" : '"');
      if (end === -1) return undefined;
      parts.push(source.slice(pos + 1, end - 1));
      pos = end;
    } else {
      const bare = /[^\s,#{}()"=]+/y;
      bare.lastIndex = pos;
      const match = bare.exec(source);
      if (!match) return undefined;
      parts.push(match[0]);
      pos = bare.lastIndex;
    }
    const next = skipWhitespace(source, pos);
    if (source[next] !== "#") return { text: parts.join("").trim(), end: pos };
    pos = next + 1;
  }
}

function parseEntry(source, at, type, bodyStart, close) {
  const keyPattern = /\s*([^\s,{}()"=]+)\s*/y;
  keyPattern.lastIndex = bodyStart;
  const keyMatch = keyPattern.exec(source);
  if (!keyMatch) {
    return { error: `@${type} entry has no citation key.`, at, resume: bodyStart };
  }
  const key = keyMatch[1];
  const keyStart = keyMatch.index + keyMatch[0].indexOf(key);
  const entry = {
    type,
    key,
    start: at,
    keyStart,
    keyEnd: keyStart + key.length,
    fields: new Map(),
  };

  let pos = keyPattern.lastIndex;
  if (source[pos] !== "," && source[pos] !== close) {
    return {
      error: `Expected a comma after citation key "${key}".`,
      at: keyStart,
      resume: pos,
    };
  }

  for (;;) {
    while (pos < source.length && /[\s,]/.test(source[pos])) pos += 1;
    if (pos >= source.length) {
      return {
        error: `Entry "${key}" is missing its closing "${close}".`,
        at: keyStart,
        resume: keyStart,
      };
    }
    if (source[pos] === close) return { entry, end: pos + 1 };

    const namePattern = /([^\s=,{}()"#%']+)\s*=/y;
    namePattern.lastIndex = pos;
    const nameMatch = namePattern.exec(source);
    if (!nameMatch) {
      return {
        error: `Malformed field in entry "${key}".`,
        at: pos,
        resume: pos,
      };
    }
    const value = parseValue(source, namePattern.lastIndex);
    if (!value) {
      return {
        error: `Field "${nameMatch[1]}" in entry "${key}" has a missing or unterminated value.`,
        at: pos,
        resume: pos,
      };
    }
    const name = nameMatch[1].toLowerCase();
    if (!entry.fields.has(name)) {
      entry.fields.set(name, { value: value.text, start: pos, end: value.end });
    }
    pos = value.end;
    const next = skipWhitespace(source, pos);
    if (source[next] !== "," && source[next] !== close) {
      return {
        error: `Expected a comma after field "${name}" in entry "${key}".`,
        at: Math.max(0, pos - 1),
        resume: pos,
      };
    }
  }
}

/** After a syntax error, resume at the next line that starts with `@`. */
function recoverFrom(source, pos) {
  const nextEntry = /\n[ \t]*@/g;
  nextEntry.lastIndex = pos;
  const match = nextEntry.exec(source);
  return match ? match.index + 1 : source.length;
}

function parseBibTex(source) {
  const entries = [];
  const errors = [];
  const header = /@\s*([A-Za-z]+)\s*([{(])/y;
  let pos = 0;

  for (;;) {
    const at = source.indexOf("@", pos);
    if (at === -1) break;
    header.lastIndex = at;
    const match = header.exec(source);
    if (!match) {
      pos = at + 1;
      continue;
    }
    const type = match[1].toLowerCase();
    const bodyStart = header.lastIndex;
    const close = match[2] === "{" ? "}" : ")";

    if (NON_REFERENCE_BLOCKS.has(type)) {
      const end = findBlockEnd(source, bodyStart, close);
      if (end === -1) {
        errors.push({ message: `@${type} block is not closed.`, at });
        pos = recoverFrom(source, bodyStart);
      } else {
        pos = end;
      }
      continue;
    }

    const result = parseEntry(source, at, type, bodyStart, close);
    if (result.entry) {
      entries.push(result.entry);
      pos = result.end;
    } else {
      errors.push({ message: result.error, at: result.at });
      pos = recoverFrom(source, result.resume);
    }
  }
  return { entries, errors };
}

// ---------------------------------------------------------------------------
// BibTeX rules
// ---------------------------------------------------------------------------

function normalizeDoi(value) {
  return value
    .replace(/[{}\\\s]/g, "")
    .toLowerCase()
    .replace(/^(?:https?:\/\/(?:dx\.)?doi\.org\/|doi:)/, "");
}

function missingFields(entry) {
  if (FIELD_CHECK_EXEMPT.has(entry.type)) return [];
  const has = (name) => {
    const field = entry.fields.get(name);
    return field !== undefined && field.value.replace(/[{}\s]/g, "") !== "";
  };
  const inherits = has("crossref") || has("xdata");

  const hasAuthor =
    has("author") ||
    (EDITOR_AS_AUTHOR.has(entry.type) && has("editor")) ||
    (ORGANIZATION_AS_AUTHOR.has(entry.type) &&
      (has("organization") || has("institution")));

  const missing = [];
  if (!hasAuthor && !inherits) missing.push("author");
  if (!has("title") && !inherits) missing.push("title");
  if (!has("year") && !has("date") && !inherits) missing.push("year");
  return missing;
}

/**
 * Lints BibTeX text. Pure: no editor, file system or network access.
 *
 * @param {string} source
 * @param {{ citedKeys?: Iterable<string> }} [options] When `citedKeys` is
 *   given, entries whose key is not in it are reported as uncited.
 * @returns {Array<{code: string, severity: "error"|"warning"|"information",
 *   message: string, start: number, end: number, key?: string}>}
 */
function lintBibTexSource(source, options = {}) {
  const { entries, errors } = parseBibTex(source);
  const diagnostics = errors.map(({ message, at }) => ({
    code: "syntax",
    severity: "error",
    message,
    start: at,
    end: Math.min(source.length, at + 1),
  }));

  const cited = options.citedKeys
    ? new Set([...options.citedKeys].map((key) => key.toLowerCase()))
    : undefined;
  const keys = new Map();
  const dois = new Map();

  for (const entry of entries) {
    const report = (code, severity, message, range) =>
      diagnostics.push({
        code,
        severity,
        message,
        start: range ? range.start : entry.keyStart,
        end: range ? range.end : entry.keyEnd,
        key: entry.key,
      });

    // BibTeX compares citation keys case-insensitively.
    const normalizedKey = entry.key.toLowerCase();
    const firstKey = keys.get(normalizedKey);
    if (firstKey !== undefined) {
      report(
        "duplicate-key",
        "error",
        `Duplicate citation key "${entry.key}" (first defined as "${firstKey}").`,
      );
    } else {
      keys.set(normalizedKey, entry.key);
    }

    const doiField = entry.fields.get("doi");
    const doi = doiField ? normalizeDoi(doiField.value) : "";
    if (doi) {
      const firstWithDoi = dois.get(doi);
      if (firstWithDoi !== undefined) {
        report(
          "duplicate-doi",
          "warning",
          `DOI ${doi} is already used by "${firstWithDoi}".`,
          doiField,
        );
      } else {
        dois.set(doi, entry.key);
      }
    }

    for (const field of missingFields(entry)) {
      report(
        "missing-field",
        "warning",
        `Entry "${entry.key}" is missing required field "${field}".`,
      );
    }

    if (
      cited &&
      !cited.has(normalizedKey) &&
      !FIELD_CHECK_EXEMPT.has(entry.type)
    ) {
      report(
        "uncited",
        "information",
        `Entry "${entry.key}" is not cited in any workspace .tex file.`,
      );
    }
  }

  return diagnostics.sort((a, b) => a.start - b.start);
}

// ---------------------------------------------------------------------------
// LaTeX rules
// ---------------------------------------------------------------------------

/** Replaces text with spaces so that offsets stay valid. */
function blank(text) {
  return text.replace(/[^\n]/g, " ");
}

function maskNonProse(source) {
  return source
    .replace(
      /\\begin\{(verbatim|lstlisting|minted)(\*?)\}[\s\S]*?\\end\{\1\2\}/g,
      blank,
    )
    .replace(/(\\[\s\S])|%[^\n]*/g, (match, escaped) =>
      escaped ? match : blank(match),
    );
}

function maskMath(source) {
  return source.replace(
    /(\\\\|\\\$)|\$\$[\s\S]*?\$\$|\$[^$\n]*\$|\\\[[\s\S]*?\\\]|\\\([\s\S]*?\\\)/g,
    (match, literal) => (literal ? match : blank(match)),
  );
}

function collectCitations(maskedSource) {
  const citations = [];
  const command =
    /\\([A-Za-z]*cite[A-Za-z]*)\*?(?:\s*\[[^\]]*\])*\s*\{([^}]*)\}/gi;
  for (const match of maskedSource.matchAll(command)) {
    const listStart = match.index + match[0].length - 1 - match[2].length;
    for (const key of match[2].matchAll(/[^,\s]+/g)) {
      const start = listStart + key.index;
      citations.push({
        key: key[0],
        start,
        end: start + key[0].length,
        nocite: match[1].toLowerCase() === "nocite",
      });
    }
  }
  return citations;
}

/** Collects literal `[n]`, `[1, 2]`, `[1-3]` and `[1]--[3]` citations. */
function collectNumericCitations(maskedSource) {
  const source = maskMath(maskedSource);
  const numbers = [];
  const group =
    /(?<=^|[\s~(,;\u2013-])\[(\d{1,3}(?:\s*(?:,|-{1,2}|\u2013)\s*\d{1,3})*)\](?!\s*\{)/gm;
  let previous;

  for (const match of source.matchAll(group)) {
    const start = match.index;
    const end = start + match[0].length;
    // `\item [1]` and similar are optional arguments, not citations.
    const before = source.slice(Math.max(0, start - 40), start);
    if (/\\[A-Za-z]+\*?\s*$/.test(before)) continue;

    const values = [];
    for (const part of match[1].split(",")) {
      const bounds = part.split(/-{1,2}|\u2013/).map(Number);
      const low = bounds[0];
      const high = bounds[bounds.length - 1];
      if (low < high) {
        for (let n = low; n <= high; n += 1) values.push(n);
      } else {
        values.push(...bounds);
      }
    }
    // IEEE numbering starts at 1, so a group with 0 is an interval or index.
    if (values.includes(0)) continue;

    if (
      previous &&
      /^\s*(?:-{1,2}|\u2013)\s*$/.test(source.slice(previous.end, start))
    ) {
      for (let n = previous.last + 1; n < values[0]; n += 1) {
        numbers.push({ number: n, start, end });
      }
    }
    for (const number of values) numbers.push({ number, start, end });
    previous = { end, last: values[values.length - 1] };
  }
  return numbers;
}

/** First appearances must run 1, 2, 3, ... */
function findOrderViolations(items) {
  const seen = new Set();
  const violations = [];
  let expected = 1;
  for (const item of items) {
    if (seen.has(item.number)) continue;
    if (item.number !== expected) violations.push({ ...item, expected });
    seen.add(item.number);
    while (seen.has(expected)) expected += 1;
  }
  return violations;
}

/**
 * Lints LaTeX text for IEEE order of first citation. `\cite` order is checked
 * against a manual `thebibliography`; IEEEtran.bst orders .bib entries itself.
 */
function lintLatexSource(source) {
  const masked = maskNonProse(source);
  const citations = collectCitations(masked);
  const diagnostics = [];

  for (const item of findOrderViolations(collectNumericCitations(masked))) {
    diagnostics.push({
      code: "citation-order",
      severity: "warning",
      message: `Citation [${item.number}] first appears where [${item.expected}] is expected. IEEE numbers references in order of first citation.`,
      start: item.start,
      end: item.end,
    });
  }

  const citedKeys = new Set(citations.map((citation) => citation.key));
  const citesEverything = citations.some(
    (citation) => citation.nocite && citation.key === "*",
  );
  const bibItems = [];
  const bibKeys = new Set();
  const bibItem = /\\bibitem\s*(?:\[[^\]]*\])?\s*\{\s*([^}]+?)\s*\}/g;
  for (const match of masked.matchAll(bibItem)) {
    const start = match.index + match[0].lastIndexOf(match[1]);
    const item = { key: match[1], start, end: start + match[1].length };
    if (bibKeys.has(item.key)) {
      diagnostics.push({
        code: "duplicate-key",
        severity: "error",
        message: `Duplicate \\bibitem key "${item.key}".`,
        start: item.start,
        end: item.end,
        key: item.key,
      });
      continue;
    }
    bibKeys.add(item.key);
    if (!citedKeys.has(item.key) && !citesEverything) {
      diagnostics.push({
        code: "uncited",
        severity: "information",
        message: `Reference "${item.key}" is not cited in this file.`,
        start: item.start,
        end: item.end,
        key: item.key,
      });
    }
    bibItems.push(item);
  }

  // Rank only references cited in the text, so one uncited item does not make
  // every later citation look out of order.
  const inText = citations.filter((citation) => !citation.nocite);
  const inTextKeys = new Set(inText.map((citation) => citation.key));
  const ranked = bibItems.filter((item) => inTextKeys.has(item.key));
  const rank = new Map(ranked.map((item, index) => [item.key, index + 1]));
  const ordered = inText
    .filter((citation) => rank.has(citation.key))
    .map((citation) => ({ ...citation, number: rank.get(citation.key) }));

  for (const item of findOrderViolations(ordered)) {
    diagnostics.push({
      code: "citation-order",
      severity: "warning",
      message: `"${item.key}" is first cited before "${ranked[item.expected - 1].key}", which precedes it in the bibliography. IEEE lists references in order of first citation.`,
      start: item.start,
      end: item.end,
      key: item.key,
    });
  }

  return diagnostics.sort((a, b) => a.start - b.start);
}

// ---------------------------------------------------------------------------
// VS Code integration
// ---------------------------------------------------------------------------

function documentKind(document) {
  const path = document.uri.path.toLowerCase();
  if (document.languageId === "bibtex" || path.endsWith(".bib")) return "bib";
  if (document.languageId === "latex" || path.endsWith(".tex")) return "tex";
  return undefined;
}

/** Returns undefined when the set of cited keys cannot be determined. */
async function collectWorkspaceCitedKeys() {
  const files = await vscode.workspace.findFiles(
    "**/*.tex",
    "**/node_modules/**",
    MAX_TEX_FILES + 1,
  );
  if (files.length === 0 || files.length > MAX_TEX_FILES) return undefined;

  const openDocuments = new Map(
    vscode.workspace.textDocuments.map((doc) => [doc.uri.toString(), doc]),
  );
  const keys = new Set();
  for (const uri of files) {
    const open = openDocuments.get(uri.toString());
    let text;
    try {
      text = open
        ? open.getText()
        : new TextDecoder().decode(await vscode.workspace.fs.readFile(uri));
    } catch {
      // With one file unreadable, "uncited" could be wrong. Skip the check.
      return undefined;
    }
    for (const citation of collectCitations(maskNonProse(text))) {
      if (citation.nocite && citation.key === "*") return undefined;
      keys.add(citation.key);
    }
  }
  return keys;
}

function toVsCodeDiagnostic(document, item) {
  const severities = {
    error: vscode.DiagnosticSeverity.Error,
    warning: vscode.DiagnosticSeverity.Warning,
    information: vscode.DiagnosticSeverity.Information,
  };
  const diagnostic = new vscode.Diagnostic(
    new vscode.Range(
      document.positionAt(item.start),
      document.positionAt(item.end),
    ),
    item.message,
    severities[item.severity],
  );
  diagnostic.source = "IEEE citations";
  diagnostic.code = item.code;
  return diagnostic;
}

function activate(context) {
  const collection =
    vscode.languages.createDiagnosticCollection("ghostize-ieee");
  const timers = new Map();

  /** Returns the number of findings, or undefined if nothing was linted. */
  async function lintDocument(document) {
    const kind = documentKind(document);
    if (!kind) return undefined;
    const version = document.version;
    const source = document.getText();
    const findings =
      kind === "bib"
        ? lintBibTexSource(source, {
            citedKeys: await collectWorkspaceCitedKeys(),
          })
        : lintLatexSource(source);
    // Drop results that became stale while workspace files were being read.
    if (document.isClosed || document.version !== version) return undefined;
    collection.set(
      document.uri,
      findings.map((item) => toVsCodeDiagnostic(document, item)),
    );
    return findings.length;
  }

  function cancelScheduled(document) {
    const id = document.uri.toString();
    clearTimeout(timers.get(id));
    timers.delete(id);
  }

  function lintInBackground(document) {
    lintDocument(document).catch((error) => {
      console.error("IEEE citation lint failed:", error);
    });
  }

  function schedule(document) {
    if (!documentKind(document)) return;
    cancelScheduled(document);
    const id = document.uri.toString();
    timers.set(
      id,
      setTimeout(() => {
        timers.delete(id);
        lintInBackground(document);
      }, DEBOUNCE_MS),
    );
  }

  context.subscriptions.push(
    collection,
    vscode.workspace.onDidOpenTextDocument(lintInBackground),
    vscode.workspace.onDidChangeTextDocument((event) =>
      schedule(event.document),
    ),
    vscode.workspace.onDidSaveTextDocument((document) => {
      // Saving a .tex file can change which .bib entries are cited.
      if (documentKind(document) !== "tex") return;
      for (const open of vscode.workspace.textDocuments) {
        if (documentKind(open) === "bib") schedule(open);
      }
    }),
    vscode.workspace.onDidCloseTextDocument((document) => {
      cancelScheduled(document);
      collection.delete(document.uri);
    }),
    vscode.commands.registerCommand(
      "ghostizeIeee.lintActiveFile",
      async () => {
        const editor = vscode.window.activeTextEditor;
        if (!editor || !documentKind(editor.document)) {
          vscode.window.setStatusBarMessage(
            "IEEE citations: open a .tex or .bib file first",
            5000,
          );
          return;
        }
        const count = await lintDocument(editor.document);
        if (count === undefined) return;
        const summary =
          count === 0
            ? "$(check) IEEE citations: no issues"
            : `$(warning) IEEE citations: ${count} ${count === 1 ? "issue" : "issues"} (see Problems)`;
        vscode.window.setStatusBarMessage(summary, 5000);
      },
    ),
    {
      dispose() {
        for (const timer of timers.values()) clearTimeout(timer);
        timers.clear();
      },
    },
  );

  vscode.workspace.textDocuments.forEach(lintInBackground);
}

function deactivate() {}

module.exports = {
  activate,
  deactivate,
  lintBibTexSource,
  lintLatexSource,
};
