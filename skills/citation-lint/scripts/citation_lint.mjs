// package.json
var version = "0.2.0";

// ../core/src/lib/citations-core.ts
var OPTIONAL_KEYS = ["container", "publisher", "city", "year", "volume", "issue", "pages", "doi", "url", "accessed", "raw"];
var CORPORATE = /\b(?:organi[sz]ation|association|university|institute|agency|ministry|department|committee|council|foundation|society|bureau|cent(?:er|re)|group|inc|consortium)\b/i;
var SUFFIX = /^(?:jr|sr|ii|iii|iv)\.?$/i;
var INITIALS = new RegExp("^(?:\\p{Lu}\\.?[\\s-]*){1,4}$", "u");
var grab = (re, s, group = 1) => re.exec(s)?.[group]?.trim() ?? "";
var trimEnds = (s) => s.replace(/^[\s,.;:]+|[\s,;:.]+$/g, "");
var normalizePages = (s) => s.replace(/\s*[-–—]+\s*/g, "\u2013");
function buildEntry(draft) {
  const optional = {};
  for (const k of OPTIONAL_KEYS) {
    const value = draft[k];
    if (value) optional[k] = value;
  }
  const missingFields = [];
  if (draft.authors.length === 0) missingFields.push("author");
  if (!draft.title) missingFields.push("title");
  if (!draft.year) missingFields.push("year");
  if (!draft.container && (draft.type === "article" || draft.type === "inproceedings")) missingFields.push("container");
  const { id, key, type, authors, title } = draft;
  return { id, key, type, authors, title, ...optional, missingFields };
}
var makeKey = (authors, year, fallback) => {
  const family = (authors[0]?.family ?? "").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
  return family ? `${family}${year}` : fallback;
};
function normalizeDoi(raw) {
  let doi = /10\.\d{4,9}\/[^\s?"“”]+/.exec(raw)?.[0] ?? "";
  const pairs = { ")": "(", "]": "[", "}": "{", ">": "<" };
  const counts = /* @__PURE__ */ new Map();
  for (const ch of doi) counts.set(ch, (counts.get(ch) ?? 0) + 1);
  let end = doi.length;
  for (; end > 0; end--) {
    const last = doi.charAt(end - 1);
    const open2 = pairs[last];
    const unbalanced = open2 !== void 0 && (counts.get(open2) ?? 0) < (counts.get(last) ?? 0);
    if (!unbalanced && !/[.,;:!'’]/.test(last)) break;
    counts.set(last, (counts.get(last) ?? 0) - 1);
  }
  doi = doi.slice(0, end);
  return /^10\.\d{4,9}\/.+/.test(doi) ? doi : "";
}
function formatInitials(given) {
  return given.split(/\s+|\.(?!-)/).map((word) => word.split("-").map((part) => [...part.replace(/[^\p{L}]/gu, "")][0] ?? "").filter(Boolean).map((ch) => `${ch.toUpperCase()}.`).join("-")).filter(Boolean).join(" ");
}
var ACCENTS = {
  "'": "\u0301",
  "`": "\u0300",
  "^": "\u0302",
  '"': "\u0308",
  "~": "\u0303",
  "=": "\u0304",
  ".": "\u0307",
  u: "\u0306",
  v: "\u030C",
  H: "\u030B",
  c: "\u0327",
  k: "\u0328",
  r: "\u030A"
};
var LETTERS = {
  ss: "\xDF",
  ae: "\xE6",
  AE: "\xC6",
  oe: "\u0153",
  OE: "\u0152",
  aa: "\xE5",
  AA: "\xC5",
  o: "\xF8",
  O: "\xD8",
  l: "\u0142",
  L: "\u0141"
};
function decodeLatex(s) {
  return s.replace(/\\(['`^"~=.])\s*\{?\\?([A-Za-z])\}?/g, (_m, a, c) => c + (ACCENTS[a] ?? "")).replace(
    /\\([uvHckr])(?:\s*\{\\?([A-Za-z])\}|\s+([A-Za-z]))/g,
    (_m, a, b, c) => (b ?? c ?? "") + (ACCENTS[a] ?? "")
  ).replace(/\\(ss|ae|AE|oe|OE|aa|AA|o|O|l|L)(?![A-Za-z])\s*(?:\{\})?/g, (_m, l) => LETTERS[l] ?? "").replace(/\\[A-Za-z]+\s*/g, "").replace(/\\([&%$#_{}])/g, "$1").replace(/[{}]/g, "").replace(/~/g, " ").replace(/\s+/g, " ").trim().normalize("NFC");
}
function splitNames(raw) {
  const separator = /\s+and\s+|\s*(?<!\\)[&;]\s*/iy;
  const out = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < raw.length; i++) {
    if (raw[i] === "{") depth++;
    else if (raw[i] === "}") depth--;
    if (depth !== 0) continue;
    separator.lastIndex = i;
    const m = separator.exec(raw);
    if (!m) continue;
    out.push(raw.slice(start, i));
    start = i + m[0].length;
    i = start - 1;
  }
  out.push(raw.slice(start));
  return out;
}
function parseSingleName(name) {
  const tokens = name.split(/\s+/);
  const last = tokens[tokens.length - 1] ?? "";
  if (tokens.length === 1 || CORPORATE.test(name)) return { family: name, given: "" };
  const bareLast = last.replace(/\.$/, "");
  if (new RegExp("^\\p{Lu}{1,3}$", "u").test(bareLast) && new RegExp("\\p{Ll}", "u").test(tokens[0] ?? "")) {
    return { family: tokens.slice(0, -1).join(" "), given: [...bareLast].map((c) => `${c}.`).join(" ") };
  }
  const particle = tokens.findIndex((t) => new RegExp("^\\p{Ll}", "u").test(t));
  const tail = SUFFIX.test(last) && tokens.length > 2 ? 2 : 1;
  const cut = particle >= 0 && particle < tokens.length - 1 ? particle : tokens.length - tail;
  return { family: tokens.slice(cut).join(" "), given: tokens.slice(0, cut).join(" ") };
}
function parseAuthors(raw) {
  const text = raw.replace(/\bet\s+al\b\.?/gi, "").replace(/\(?\beds?\.\)?/gi, "").trim();
  const oxford = /,\s*(?:and\s|&)/i.test(text);
  const authors = [];
  for (const chunk of splitNames(text)) {
    const corporate = grab(/^\{([^{}\\]+)\}$/, chunk.trim());
    if (corporate) {
      authors.push({ family: corporate, given: "" });
      continue;
    }
    const parts = decodeLatex(chunk).replace(/^(?:and|&)\s+/i, "").split(",").map((p) => p.trim()).filter((p) => new RegExp("\\p{L}", "u").test(p) && !/^others$/i.test(p));
    const listLike = parts.length > 2 || oxford;
    for (let i = 0; i < parts.length; i++) {
      const part = parts[i] ?? "";
      const next = parts[i + 1];
      const after = parts[i + 2];
      if (next === void 0) {
        authors.push(parseSingleName(part));
        continue;
      }
      if (SUFFIX.test(next) && after !== void 0) {
        authors.push({ family: `${part} ${next}`, given: after });
        i += 2;
        continue;
      }
      const leadsWithInitial = new RegExp("^\\p{Lu}\\.[\\s-]*\\p{Lu}", "u").test(part);
      if (!INITIALS.test(next) && (leadsWithInitial || listLike && part.includes(" "))) {
        authors.push(parseSingleName(part));
        continue;
      }
      const suffix = after !== void 0 && SUFFIX.test(after) ? after : "";
      authors.push({ family: suffix ? `${part} ${suffix}` : part, given: next });
      i += suffix ? 2 : 1;
    }
  }
  return authors;
}
function closingBrace(s, open2) {
  let depth = 0;
  for (let i = open2; i < s.length; i++) {
    if (s[i] === "{") depth++;
    else if (s[i] === "}" && --depth === 0) return i;
  }
  return -1;
}
function parseFields(body, macros) {
  const fields = /* @__PURE__ */ new Map();
  const name = /[\s,]*([A-Za-z][\w:-]*)\s*=\s*/y;
  const bare = /[^\s,#{}"]+/y;
  let pos = 0;
  while (pos < body.length) {
    name.lastIndex = pos;
    const m = name.exec(body);
    if (!m) {
      const comma = body.indexOf(",", pos);
      if (comma < 0) break;
      pos = comma + 1;
      continue;
    }
    pos = name.lastIndex;
    let value = "";
    for (; ; ) {
      if (body[pos] === "{") {
        const close = closingBrace(body, pos);
        const end = close < 0 ? body.length : close;
        value += body.slice(pos + 1, end);
        pos = end + 1;
      } else if (body[pos] === '"') {
        let end = pos + 1;
        for (let depth = 0; end < body.length && (body[end] !== '"' || depth > 0); end++) {
          if (body[end] === "{") depth++;
          else if (body[end] === "}") depth--;
        }
        value += body.slice(pos + 1, end);
        pos = end + 1;
      } else {
        bare.lastIndex = pos;
        const word = bare.exec(body)?.[0] ?? "";
        value += macros.get(word.toLowerCase()) ?? word;
        pos += word.length;
      }
      const concat = /^\s*#\s*/.exec(body.slice(pos));
      if (!concat) break;
      pos += concat[0].length;
    }
    const key = (m[1] ?? "").toLowerCase();
    if (!fields.has(key)) fields.set(key, value.trim());
  }
  return fields;
}
function matchBraces(s) {
  const pairs = /* @__PURE__ */ new Map();
  const open2 = [];
  for (let i = 0; i < s.length; i++) {
    if (s[i] === "{") open2.push(i);
    else if (s[i] === "}") {
      const start = open2.pop();
      if (start !== void 0) pairs.set(start, i);
    }
  }
  return pairs;
}
var BIB_TYPES = /* @__PURE__ */ new Map([
  ["article", "article"],
  ["book", "book"],
  ["proceedings", "book"],
  ["inproceedings", "inproceedings"],
  ["conference", "inproceedings"],
  ["incollection", "inproceedings"],
  ["online", "webpage"],
  ["electronic", "webpage"],
  ["www", "webpage"],
  ["phdthesis", "thesis"],
  ["mastersthesis", "thesis"],
  ["thesis", "thesis"]
]);
function parseBibTex(input) {
  const entries = [];
  const macros = /* @__PURE__ */ new Map();
  const head = /@(\w+)\s*\{/g;
  const braces = matchBraces(input);
  for (let m = head.exec(input); m; m = head.exec(input)) {
    const open2 = head.lastIndex - 1;
    let end = braces.get(open2) ?? -1;
    if (end < 0) {
      const next = input.slice(open2).search(/\n\s*@\w+\s*\{/);
      end = next < 0 ? input.length : open2 + next;
    }
    head.lastIndex = end;
    const kind = (m[1] ?? "").toLowerCase();
    const body = input.slice(open2 + 1, end);
    if (kind === "string") for (const [k, v] of parseFields(body, macros)) macros.set(k, v);
    if (kind === "string" || kind === "comment" || kind === "preamble") continue;
    const citeKey = grab(/^\s*([^,={}"]*?)\s*(?:,|$)/, body);
    const fields = parseFields(citeKey ? body.slice(body.indexOf(citeKey) + citeKey.length) : body, macros);
    const get = (...names) => names.map((n) => decodeLatex(fields.get(n) ?? "")).find(Boolean) ?? "";
    const link = `${fields.get("url") ?? ""} ${fields.get("howpublished") ?? ""}`.replace(/\\([_%&#~])/g, "$1");
    const authors = parseAuthors(fields.get("author") ?? "");
    const year = grab(/(\d{4})/, get("year", "date")) || get("year");
    const id = `bib-${entries.length + 1}`;
    entries.push(buildEntry({
      id,
      key: citeKey || makeKey(authors, year, id),
      type: BIB_TYPES.get(kind) ?? "misc",
      authors,
      title: get("title"),
      year,
      container: get("journal", "journaltitle", "booktitle", "archiveprefix"),
      publisher: get("publisher", "school", "institution", "organization"),
      city: get("address", "location"),
      volume: get("volume"),
      issue: get("number", "issue"),
      pages: normalizePages(get("pages")),
      doi: normalizeDoi(fields.get("doi") ?? "") || (/doi\.org\//i.test(link) ? normalizeDoi(link) : ""),
      url: grab(/(https?:\/\/[^\s{}]+)/, link),
      accessed: get("urldate"),
      raw: input.slice(m.index, end + 1).trim()
    }));
  }
  return entries;
}
function splitReferences(input) {
  const marker = /^\s*(?:\[\d+\]|\d{1,3}[.)](?=\s))\s*/;
  const lines2 = input.split(/\r?\n/);
  const numbered = lines2.some((l) => marker.test(l));
  const refs = [];
  let joinable = false;
  for (const line of lines2) {
    const text = line.replace(marker, "").trim();
    if (!text || /^(?:references|bibliography|works cited)\s*:?$/i.test(text)) {
      joinable = false;
      continue;
    }
    if (joinable && !marker.test(line)) refs.push(`${refs.pop() ?? ""} ${text}`);
    else refs.push(text);
    joinable = numbered;
  }
  return refs;
}
var looksLikeAuthors = (s) => new RegExp(",|&|\\band\\b|\\bet al|\\b\\p{Lu}\\.", "u").test(s) || CORPORATE.test(s) || s.split(/\s+/).length <= 4 && s.split(/\s+/).every((w) => new RegExp("^\\p{Lu}", "u").test(w));
function splitTitle(text) {
  const m = new RegExp("^(.*?(?:[^\\s.]{2}|\\))[.?!])\\s+(?!\\p{Ll})(\\S.*)$", "u").exec(text);
  return m ? [m[1] ?? "", m[2] ?? ""] : [text, ""];
}
function parseReference(raw, index) {
  const doi = normalizeDoi(raw);
  const link = grab(/(https?:\/\/[^\s<>"“”]+)/, raw).replace(/[.,;:)\]]+$/, "");
  const accessedRe = new RegExp("\\b(?:accessed|retrieved)(?:\\s+on)?:?\\s*(\\d{4}-\\d{2}-\\d{2}|(?:\\d{1,2}\\s+)?\\p{L}+\\.?\\s+(?:\\d{1,2},?\\s+)?\\d{4})", "iu");
  const body = raw.replace(accessedRe, " ").replace(/https?:\/\/\S+/g, " ").replace(/(?:\bdoi\s*:?\s*)?\b10\.\d{4,9}\/\S+/gi, " ").replace(/\bdoi\s*:|\[online\]\.?|\b(?:available(?:\s+(?:at|from))?|retrieved from)\s*:?(?=\s*[.,]?\s*$)/gi, " ").replace(/\s+/g, " ").trim();
  const yearParen = /\(((?:1[5-9]|20)\d{2}|n\.d\.)[a-z]?(?:,[^)]*)?\)/.exec(body);
  const quoted = /["“]([^"“”]+)["”]/.exec(body);
  let authorText = "";
  let title = "";
  let rest = "";
  if (quoted) {
    authorText = body.slice(0, quoted.index);
    title = quoted[1] ?? "";
    rest = body.slice(quoted.index + quoted[0].length);
  } else if (yearParen && yearParen.index > 0 && new RegExp("\\p{L}{2}", "u").test(body.slice(yearParen.index + yearParen[0].length))) {
    authorText = body.slice(0, yearParen.index);
    [title, rest] = splitTitle(body.slice(yearParen.index + yearParen[0].length).replace(/^[\s.,:]+/, ""));
  } else {
    const boundary = /\.\s+(?=[\p{Lu}\d][\p{L}\d'’:-]*\s+(?!and\b|&|et\b))/u.exec(body) ?? new RegExp("(?<=\\p{Ll}{2})\\.\\s+", "u").exec(body);
    const lead = boundary ? body.slice(0, boundary.index + 1) : "";
    authorText = looksLikeAuthors(lead) ? lead : "";
    [title, rest] = splitTitle(authorText && boundary ? body.slice(boundary.index + boundary[0].length) : body);
  }
  title = title.trim().replace(/[\s,.;:]+$/, "");
  const authors = parseAuthors(authorText.replace(/\([^)]*\d{4}[^)]*\)/g, " ").replace(/[,.\s]+(?:1[5-9]|20)\d{2}[a-z]?[.,\s]*$/, "").replace(/[\s,:]+$/, ""));
  const parenYear = yearParen?.[1] === "n.d." ? "" : yearParen?.[1];
  const looseYears = `${authorText} ${rest}`.match(/(?<![\d:–-])(?:1[5-9]|20)\d{2}(?!\d|\s*[-–]|\.\d)/g);
  const year = parenYear ?? looseYears?.at(-1) ?? "";
  const compact = /\b(\d{1,4})\s*\((\d[\d–-]*)\)/.exec(rest);
  const compactIssue = compact?.[2] ?? "";
  const volume = grab(/\bvol(?:ume)?\.?\s*(\d+)/i, rest) || (compact?.[1] ?? "") || grab(/;\s*(\d+)\s*:/, rest) || grab(/,\s*(\d{1,3})\s*[,:]/, rest);
  const issue = grab(/\b(?:no|issue|iss)\.?\s*(\d+)/i, rest) || (compactIssue === year ? "" : compactIssue);
  const pages = grab(/\b(?:pp?|pages?)\.?\s*([A-Za-z]?\d+(?:\s*[-–—]+\s*[A-Za-z]?\d+)?)/i, rest) || grab(/[,:]\s*([A-Za-z]?\d+\s*[-–—]+\s*[A-Za-z]?\d+)/, rest) || grab(/\)\s*:\s*(e?\d+)/, rest);
  const venue = rest.replace(/^[\s,.;]+/, "").replace(/^in:?\s+/i, "");
  const cut = venue.search(/\(|\b(?:vol(?:ume)?|no|issue|pp?|pages?)\b\.?\s*\d|\b\d+\s*[(:,;]|\b\d{4}\b|\b\d+[\s.]*$/i);
  const source = trimEnds(cut < 0 ? venue : venue.slice(0, cut));
  const isProceedings = /^[\s,.;]*in\b/i.test(rest) || /\b(?:proceedings|proc|conference|symposium|workshop)\b/i.test(source);
  const isThesis = /\b(?:ph\.?\s?d\.?|doctoral|master['’]?s?)\s+(?:thesis|dissertation)/i.test(body);
  const isBook = !volume && !isProceedings && /\b(?:press|publish(?:ers?|ing)|books|verlag|springer|wiley|elsevier|routledge|pearson|penguin|mcgraw|o['’]reilly)\b/i.test(source);
  const type = isThesis ? "thesis" : isBook ? "book" : isProceedings ? "inproceedings" : link && !doi && !volume && !pages ? "webpage" : source ? "article" : "misc";
  const place = isBook ? /^([^:]+):\s*(.+)$/.exec(source) : null;
  const publisher = isBook ? place?.[2] ?? source : isThesis ? trimEnds(source.replace(/^.*?\b(?:thesis|dissertation)\b/i, "")) : "";
  const id = `ref-${index + 1}`;
  return buildEntry({
    id,
    key: makeKey(authors, year, id),
    type,
    authors,
    title,
    year,
    volume,
    issue,
    publisher,
    doi,
    raw,
    container: isBook || isThesis ? "" : source,
    city: place?.[1]?.trim() ?? "",
    pages: normalizePages(pages),
    url: /doi\.org\//i.test(link) ? "" : link,
    accessed: grab(accessedRe, raw)
  });
}
function parseReferenceLines(input) {
  return /@\w+\s*\{/.test(input) ? parseBibTex(input) : splitReferences(input).map(parseReference);
}

// ../core/src/lib/citations-ieee-chicago.ts
var IEEE_THESIS = { phd: "Ph.D. dissertation", masters: "Master's thesis", unknown: "thesis" };
var CHICAGO_THESIS = { phd: "PhD diss.", masters: "master's thesis", unknown: "thesis" };
var join = (parts, sep) => parts.filter((p) => p !== void 0 && p !== "").join(sep);
var label = (prefix, value) => value ? `${prefix}${value}` : void 0;
var cleanTitle = (title) => title.trim().replace(/\s*\.$/, "");
var fullName = (a) => join([a.given, a.family], " ");
var imprint = (e, year) => join([join([e.city, e.publisher], ": "), year], ", ");
function quote(title, stop) {
  const text = cleanTitle(title).replace(/["“”]/g, "'");
  return text ? `"${text}${stop}"` : "";
}
function finish(text) {
  const s = text.trim().replace(/,("?)$/, "$1");
  if (s === "" || /[.?!]["']?$/.test(s)) return s;
  return s.endsWith('"') ? `${s.slice(0, -1)}."` : `${s}.`;
}
var sentences = (parts) => join(parts.map((p) => finish(p ?? "")), " ");
function serial(names) {
  const last = names[names.length - 1] ?? "";
  if (names.length < 3) return names.join(" and ");
  return `${names.slice(0, -1).join(", ")}, and ${last}`;
}
var pageRange = (pages) => pages?.trim().replace(/(\d)\s*(?:-{1,3}|[–—])\s*(?=[A-Za-z]?\d)/g, "$1\u2013");
function degreeOf(e) {
  const raw = e.raw ?? "";
  if (/phdthesis|ph\.?\s?d\b|doctoral/i.test(raw)) return "phd";
  return /mastersthesis|master['’]?s thesis/i.test(raw) ? "masters" : "unknown";
}
function parseReferences(input) {
  const bibitemRe = /^\s*\\bibitem(?:\[[^\]]*\])?\{([^}]+)\}\s*(.+)$/gm;
  const bibitems = [...input.matchAll(bibitemRe)];
  let parsed;
  if (bibitems.length > 0) {
    parsed = bibitems.map((m, i) => {
      const parsedLine = parseReferenceLines(m[2] ?? "")[0];
      return {
        ...parsedLine ?? { id: `ref-${i + 1}`, key: "", type: "misc", authors: [], title: m[2] ?? "", missingFields: ["author", "year"] },
        key: (m[1] ?? "").trim() || `ref${i + 1}`
      };
    });
  } else {
    parsed = /^\s*@\w+\s*[{(]/m.test(input) ? parseBibTex(input) : parseReferenceLines(input);
  }
  const used = /* @__PURE__ */ new Set();
  return parsed.map((entry, i) => {
    const base = entry.key || `ref${i + 1}`;
    let key = base;
    for (let n = 2; used.has(key); n += 1) key = `${base}-${n}`;
    used.add(key);
    return { ...entry, key };
  });
}
function formatIeee(e) {
  const names = e.authors.map((a) => join([formatInitials(a.given), a.family], " "));
  const authors = names.length > 6 ? `${names[0] ?? ""} et al.` : serial(names);
  const pages = pageRange(e.pages);
  const pp = label(pages && /[–,]/.test(pages) ? "pp. " : "p. ", pages);
  const vol = label("vol. ", e.volume);
  const no = label("no. ", e.issue);
  const doi = e.doi ? `doi: ${normalizeDoi(e.doi)}` : void 0;
  const title = quote(e.title, /[?!]$/.test(cleanTitle(e.title)) ? "" : ",");
  const lead = join([label("", authors && `${authors},`), title], " ");
  const compose = (parts) => finish(join([lead, join(parts, ", ")], " "));
  let text;
  switch (e.type) {
    case "article":
      text = compose([e.container, vol, no, pp, e.year, doi]);
      break;
    case "inproceedings":
      text = compose([label("in ", e.container), e.city, e.year, vol, no, pp, doi]);
      break;
    case "book":
      text = sentences([join([authors, cleanTitle(e.title)], ", "), join([imprint(e, e.year), vol, pp, doi], ", ")]);
      break;
    case "thesis":
      text = compose([IEEE_THESIS[degreeOf(e)], e.container ?? e.publisher, e.city, e.year, doi]);
      break;
    case "webpage":
      text = sentences([authors, quote(e.title, ""), join([e.container ?? e.publisher, e.year], ", "), doi]);
      break;
    case "misc":
      text = compose([e.container, e.publisher, vol, no, pp, e.year, doi]);
      break;
  }
  if (doi || !e.url) return text;
  return join([text, finish(label("Accessed: ", e.accessed) ?? ""), `[Online]. Available: ${e.url}`], " ");
}
var escapeLatex = (s) => s.replace(/(?<!\\)([&%$#_])/g, "\\$1").replace(/~/g, "\\textasciitilde{}").replace(/–/g, "--");
var toBibitem = (e, text) => `\\bibitem{${e.key}}
${escapeLatex(text).replace(/"([^"]*)"/g, "``$1''")}`;
function toBibTex(e) {
  const degree = degreeOf(e);
  const thesisType = degree === "phd" ? "phdthesis" : degree === "masters" ? "mastersthesis" : "misc";
  const type = e.type === "thesis" ? thesisType : e.type === "webpage" ? "misc" : e.type;
  const containerFields = {
    article: "journal",
    inproceedings: "booktitle",
    book: "series",
    phdthesis: "school",
    mastersthesis: "school"
  };
  const isThesis = type === "phdthesis" || type === "mastersthesis";
  const container = isThesis ? e.container ?? e.publisher : e.container;
  const authors = e.authors.map((a) => a.given ? `${a.family}, ${a.given}` : `{${a.family}}`).join(" and ");
  const text = (value) => value ? escapeLatex(value) : void 0;
  const fields = [
    ["author", text(authors)],
    ["title", text(cleanTitle(e.title))],
    [containerFields[type] ?? "howpublished", text(container)],
    ["publisher", isThesis ? void 0 : text(e.publisher)],
    ["address", text(e.city)],
    ["volume", text(e.volume)],
    ["number", text(e.issue)],
    ["pages", text(pageRange(e.pages))],
    ["year", text(e.year)],
    ["doi", e.doi ? normalizeDoi(e.doi) : void 0],
    ["url", e.url],
    ["note", text(label("Accessed: ", e.accessed))]
  ];
  const body = fields.filter(([, value]) => value).map(([name, value]) => `  ${name} = {${value ?? ""}}`);
  return `@${type}{${e.key},
${body.join(",\n")}
}`;
}
function citedNumbers(bodyText, entries) {
  const prose = bodyText.split(/^\s*(?:references|bibliography)\s*:?\s*$/im)[0] ?? "";
  const text = prose.replace(/(\d)\]\s*[-–—]\s*\[(?=\d)/g, "$1\u2013");
  const seen = /* @__PURE__ */ new Set();
  const keyIndex = /* @__PURE__ */ new Map();
  entries.forEach((entry, idx) => keyIndex.set(entry.key.toLowerCase(), idx + 1));
  for (const match of text.matchAll(/\\cite[a-z]*(?:\[[^\]]*\])*\{([^}]+)\}/g)) {
    for (const rawKey of (match[1] ?? "").split(",")) {
      const idx = keyIndex.get(rawKey.trim().toLowerCase());
      if (idx !== void 0) seen.add(idx);
    }
  }
  for (const match of text.matchAll(/\[\s*(\d{1,3}(?:\s*[-–—,;]\s*\d{1,3})*)\s*(?:,\s*[A-Za-z§][^\]]*)?\]/g)) {
    const numbers = (match[1] ?? "").split(/[,;]/).flatMap((part) => {
      const [from = 0, to = from] = part.split(/[-–—]/).map(Number);
      return Array.from({ length: Math.max(0, to - from + 1) }, (_, i) => from + i);
    });
    if (!numbers.includes(0)) numbers.forEach((n) => seen.add(n));
  }
  return [...seen];
}
var normalizeText = (s) => s.normalize("NFKD").replace(new RegExp("\\p{M}", "gu"), "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
function buildAndLintIeee(bodyText, referencesInput) {
  const entries = parseReferences(referencesInput);
  const cited = citedNumbers(bodyText, entries);
  const issues = [];
  const add = (severity, code, message, refKey) => {
    issues.push({ severity, code, message, ...refKey === void 0 ? {} : { refKey } });
  };
  let highest = 0;
  for (const n of cited) {
    const key = entries[n - 1]?.key;
    if (n < highest) add("error", "OUT_OF_ORDER", `[${n}] first appears after [${highest}]; number references in order of first citation.`, key);
    if (n > entries.length) add("error", "MISSING_REF", `[${n}] is cited, but the list has ${entries.length} reference(s).`, `[${n}]`);
    highest = Math.max(highest, n);
  }
  let previous = 0;
  for (const n of [...cited].sort((a, b) => a - b)) {
    const from = previous + 1;
    if (n > from) add("warning", "NUMBER_GAP", `${from === n - 1 ? `[${from}] is` : `[${from}]\u2013[${n - 1}] are`} never cited, but [${n}] is.`);
    previous = n;
  }
  const firstSeen = /* @__PURE__ */ new Map();
  entries.forEach((e, i) => {
    const title = normalizeText(e.title);
    const ids = [e.doi ? `doi:${normalizeDoi(e.doi).toLowerCase()}` : "", title ? `title:${title}|${e.year ?? ""}` : ""].filter(Boolean);
    const original = ids.map((id) => firstSeen.get(id)).find((n) => n !== void 0);
    if (original !== void 0) add("error", "DUPLICATE_ENTRY", `[${i + 1}] duplicates [${original}].`, e.key);
    for (const id of ids) if (!firstSeen.has(id)) firstSeen.set(id, i + 1);
    if (!cited.includes(i + 1)) add("warning", "UNCITED_ENTRY", `[${i + 1}] is never cited in the text.`, e.key);
    if (e.missingFields.length > 0) add("warning", "MISSING_FIELD", `[${i + 1}] is missing: ${e.missingFields.join(", ")}.`, e.key);
  });
  const formatted = entries.map(formatIeee);
  const errorCount = issues.filter((x) => x.severity === "error").length;
  return {
    formattedList: formatted.map((text, i) => `[${i + 1}] ${text}`),
    bibitemOutput: entries.map((e, i) => toBibitem(e, formatted[i] ?? "")).join("\n\n"),
    cleanBibTex: entries.map(toBibTex).join("\n\n"),
    issues,
    citeCount: cited.length,
    entryCount: entries.length,
    errorCount,
    warningCount: issues.length - errorCount
  };
}
var chicagoLink = (e) => e.doi ? `https://doi.org/${normalizeDoi(e.doi)}` : e.url;
var noteNames = (names) => names.length > 3 ? `${names[0] ?? ""} et al.` : serial(names);
function shortTitle(title) {
  const main2 = cleanTitle(title).split(/:\s/)[0] ?? "";
  const words = main2.split(/\s+/);
  if (words.length <= 4) return main2;
  const kept = words.slice(/^(?:a|an|the)$/i.test(words[0] ?? "") ? 1 : 0).slice(0, 4);
  while (kept.length > 1 && /^(?:a|an|the|of|in|on|for|and|or|to|with|by|from|at|as)$/i.test(kept[kept.length - 1] ?? "")) kept.pop();
  return kept.join(" ").replace(/[,;]$/, "");
}
function journalPart(e, authorDate) {
  const issue = authorDate && e.volume ? label(" (", e.issue && `${e.issue})`) : label(", no. ", e.issue);
  const source = `${join([e.container, e.volume], " ")}${issue ?? ""}`.replace(/^, /, "");
  const dated = join([source, authorDate ? void 0 : label("(", e.year && `${e.year})`)], " ");
  return join([dated, pageRange(e.pages)], ": ");
}
function fullNote(e) {
  const authors = noteNames(e.authors.map(fullName));
  const link = chicagoLink(e);
  const pages = pageRange(e.pages);
  const published = imprint(e, e.year);
  const parens = published ? `(${published})` : void 0;
  if (e.type === "book") return finish(join([authors, join([cleanTitle(e.title), parens], " "), pages, link], ", "));
  const lead = authors ? `${authors},` : "";
  if (e.type === "thesis") {
    const details = join([CHICAGO_THESIS[degreeOf(e)], e.container ?? e.publisher, e.year], ", ");
    return finish(join([join([lead, quote(e.title, ""), `(${details})`], " "), pages, link], ", "));
  }
  let rest = [e.container, e.publisher, e.year, pages, label("accessed ", e.accessed), link];
  if (e.type === "article") rest = [journalPart(e, false), link];
  if (e.type === "inproceedings") rest = [join([label("in ", e.container), parens], " "), pages, link];
  return finish(join([lead, quote(e.title, ","), join(rest, ", ")], " "));
}
function shortNote(e) {
  const authors = noteNames(e.authors.map((a) => a.family));
  const title = shortTitle(e.title);
  if (e.type === "book") return finish(join([authors, title, pageRange(e.pages)], ", "));
  return finish(join([authors ? `${authors},` : "", quote(title, ","), pageRange(e.pages)], " "));
}
function bibliographyAuthors(e) {
  const names = e.authors.map((a, i) => i === 0 ? join([a.family, a.given], ", ") : fullName(a));
  if (names.length > 10) return `${names.slice(0, 7).join(", ")}, et al.`;
  return names.length === 2 ? names.join(", and ") : serial(names);
}
function bibliographyEntry(e, dateLabel) {
  const authorDate = dateLabel !== void 0;
  const year = authorDate ? void 0 : e.year;
  const authors = bibliographyAuthors(e);
  const title = e.type === "book" ? cleanTitle(e.title) : quote(e.title, "");
  const lead = authors ? [authors, dateLabel, title] : [title, dateLabel];
  let rest = [join([e.container, e.publisher], ", "), year, pageRange(e.pages), label("Accessed ", e.accessed)];
  if (e.type === "article") rest = [journalPart(e, authorDate)];
  if (e.type === "book") rest = [imprint(e, year)];
  if (e.type === "inproceedings") rest = [label("In ", join([e.container, pageRange(e.pages)], ", ")), imprint(e, year)];
  if (e.type === "thesis") rest = [join([CHICAGO_THESIS[degreeOf(e)], e.container ?? e.publisher, year], ", ")];
  return sentences([...lead, ...rest, chicagoLink(e)]);
}
var COLLATOR = new Intl.Collator("en", { sensitivity: "base" });
function compareEntries(a, b, byYear) {
  const compare = (x, y) => COLLATOR.compare(x, y);
  const title = (e) => cleanTitle(e.title).replace(/^(?:a|an|the)\s+/i, "");
  const first = (e) => e.authors[0]?.family || title(e);
  const all = (e) => e.authors.map((x) => `${x.family} ${x.given}`).join(" ");
  return compare(first(a), first(b)) || compare(all(a), all(b)) || (byYear ? compare(a.year ?? "", b.year ?? "") : 0) || compare(title(a), title(b));
}
function buildChicagoTurabian(referencesInput, citationOrderKeys, mode = "notes-bib") {
  const entries = parseReferences(referencesInput);
  const authorDate = mode === "author-date";
  const byKey = new Map(entries.map((e) => [e.key, e]));
  const keys = entries.map((e) => e.key);
  const order = citationOrderKeys.length > 0 ? citationOrderKeys.map((k) => k.trim()) : [...keys, ...keys.slice(0, 1)];
  const sorted = [...entries].sort((a, b) => compareEntries(a, b, authorDate));
  const citeName = (e) => noteNames(e.authors.map((a) => a.family)) || quote(shortTitle(e.title), "");
  const groups = /* @__PURE__ */ new Map();
  const groupId = (e) => `${citeName(e)}|${e.year ?? ""}`;
  for (const e of sorted) groups.set(groupId(e), [...groups.get(groupId(e)) ?? [], e.key]);
  const dateLabel = (e) => {
    const group = groups.get(groupId(e)) ?? [];
    const suffix = group.length > 1 ? String.fromCharCode(97 + group.indexOf(e.key)) : "";
    return e.year ? `${e.year}${suffix}` : `n.d.${suffix && `-${suffix}`}`;
  };
  const warnings = entries.filter((e) => e.missingFields.length > 0).map((e) => `${e.key} is missing: ${e.missingFields.join(", ")}.`);
  for (const key of new Set(order)) if (!byKey.has(key)) warnings.push(`Citation key "${key}" does not match any reference.`);
  for (const key of keys) if (!order.includes(key)) warnings.push(`${key} is listed but never cited.`);
  const sequence = [];
  const authorDateCites = [];
  const noted = /* @__PURE__ */ new Set();
  for (const key of order) {
    const entry = byKey.get(key);
    if (!entry) continue;
    if (authorDate) {
      authorDateCites.push(`(${join([citeName(entry), dateLabel(entry)], " ")})`);
      continue;
    }
    const kind = noted.has(key) ? "short" : "full";
    noted.add(key);
    sequence.push({ noteNumber: sequence.length + 1, sourceKey: key, kind, noteText: kind === "full" ? fullNote(entry) : shortNote(entry) });
  }
  const bibliography = sorted.map((e) => bibliographyEntry(e, authorDate ? dateLabel(e) : void 0));
  return { mode, sequence, bibliography, authorDateCites, warnings };
}

// ../core/src/lib/citations-cse-apa.ts
var NUMERIC_GROUP = /^\d+(?:\s*[-–—,;]\s*\d+)*$/;
var REF_LABEL = /^\s*(?:\[(\d{1,4})\]\s*|\((\d{1,4})\)\s+|(\d{1,4})[.)]\s+)/;
var UNKNOWN_DATE = "[date unknown]";
var MAX_CITE_PART = 500;
var fold = (s) => s.normalize("NFD").replace(new RegExp("\\p{M}", "gu"), "").replace(/’/g, "'").toLowerCase().trim();
var sentence = (s) => s === "" || /[.?!]$/.test(s) ? s : `${s}.`;
var joinSentences = (parts) => parts.map((p) => sentence(p.trim())).filter(Boolean).join(" ");
var pageRange2 = (pages) => pages.replace(/\s*[-–—]+\s*/g, "\u2013");
function initialParts(given) {
  return given.replace(/\.\s*-/g, "-").split(/[\s.]+/).filter(Boolean).flatMap((token) => new RegExp("^\\p{Lu}{2,3}$", "u").test(token) ? Array.from(token) : [token.split("-").filter(Boolean).map((p) => (Array.from(p)[0] ?? "").toUpperCase()).join("-")]);
}
function doiUrl(doi) {
  const bare = doi ? /10\.\d{4,9}\/\S+/.exec(normalizeDoi(doi))?.[0] : void 0;
  return bare ? `https://doi.org/${bare}` : "";
}
function sourceYear(entry) {
  const year = entry.year ?? "";
  if (!/^\d{4}$/.test(year)) return year;
  return year + (new RegExp(`\\b${year}([a-z])\\b`).exec(entry.raw ?? "")?.[1] ?? "");
}
function inTextAuthor(entry) {
  const [first, second] = entry.authors;
  if (!first) return entry.title.split(/\s+/).slice(0, 3).join(" ") || entry.key;
  if (!second) return first.family;
  return entry.authors.length === 2 ? `${first.family} and ${second.family}` : `${first.family} et al.`;
}
function formatCse(entry, nameYear, year) {
  if (!entry.title && entry.raw) return entry.raw.replace(REF_LABEL, "").trim();
  const names = entry.authors.slice(0, 10).map((a) => `${a.family} ${initialParts(a.given).join("").replace(/-/g, "")}`.trim());
  const authors = names.join(", ") + (entry.authors.length > 10 ? ", et al." : "");
  const issue = entry.issue ? `(${entry.issue})` : "";
  const pages = entry.pages ? pageRange2(entry.pages) : "";
  const isArticle = entry.type === "article";
  const locator = isArticle ? `${entry.volume ?? ""}${issue}${pages ? `:${pages}` : ""}` : "";
  const imprint2 = isArticle ? "" : [entry.city, entry.publisher].filter(Boolean).join(": ");
  const pageNote = !isArticle && pages ? `p. ${pages}` : "";
  const container = entry.container ? entry.type === "inproceedings" ? `In: ${entry.container}` : entry.container : "";
  const link = doiUrl(entry.doi) || (entry.url ? `${entry.accessed ? `[accessed ${entry.accessed}]. ` : ""}${entry.url}` : "");
  const core = nameYear ? [authors, year, entry.title, container, imprint2, locator, pageNote] : [authors, entry.title, container, imprint2 ? `${imprint2}; ${year}` : `${year}${locator ? `;${locator}` : ""}`, pageNote];
  return [joinSentences(core), link].filter(Boolean).join(" ");
}
function compressNumbers(values) {
  const sorted = [...new Set(values)].sort((a, b) => a - b);
  const runs = [];
  for (const n of sorted) {
    const last = runs[runs.length - 1];
    if (last && n === last.end + 1) last.end = n;
    else runs.push({ start: n, end: n });
  }
  return runs.map(({ start, end }) => start === end ? `${start}` : end === start + 1 ? `${start},${end}` : `${start}\u2013${end}`).join(",");
}
function convertCseSystem(bodyText, referencesInput, targetSystem) {
  const entries = parseReferenceLines(referencesInput);
  const warnings = /* @__PURE__ */ new Set();
  const sourceLines = referencesInput.split(/\r?\n/).filter((l) => l.trim() !== "");
  const labels = entries.map((entry, i) => {
    const line = sourceLines.length === entries.length ? sourceLines[i] : entry.raw;
    const m = REF_LABEL.exec(line ?? "");
    return String(Number(m?.[1] ?? m?.[2] ?? m?.[3] ?? i + 1));
  });
  const byLabel = /* @__PURE__ */ new Map();
  labels.forEach((label2, i) => {
    if (byLabel.has(label2)) warnings.add(`Reference number ${label2} is used more than once; the first entry was used.`);
    else byLabel.set(label2, i);
  });
  entries.forEach((e, i) => {
    if (e.missingFields.length > 0) warnings.add(`Reference ${labels[i] ?? i + 1} is missing: ${e.missingFields.join(", ")}.`);
  });
  const people = entries.map((entry, index) => ({
    entry,
    index,
    family: fold(entry.authors[0]?.family ?? inTextAuthor(entry)),
    inText: fold(inTextAuthor(entry)),
    year: sourceYear(entry)
  }));
  const byYear = /* @__PURE__ */ new Map();
  for (const person of people) {
    const year = person.year.slice(0, 4);
    const group = byYear.get(year);
    if (group) group.push(person);
    else byYear.set(year, [person]);
  }
  const searchAuthor = (authorText, year, narrative) => {
    const etAl = /\bet\s+al\b/i.test(authorText);
    const names = authorText.replace(/,?\s*\bet\s+al\b\.?/i, "").split(/\s*(?:,|&|\band\b)\s*/i).map(fold).filter(Boolean);
    const [first, second] = names;
    if (!first) return null;
    const wanted = fold(authorText);
    let hits = (byYear.get(year.slice(0, 4)) ?? []).filter(({ family, inText }) => family === first || inText === wanted || narrative && family.endsWith(` ${first}`));
    const narrow = (test) => {
      const kept = hits.filter(({ entry }) => test(entry));
      if (hits.length > 1 && kept.length > 0) hits = kept;
    };
    narrow((e) => sourceYear(e) === year);
    narrow((e) => etAl ? e.authors.length > 2 : second ? fold(e.authors[1]?.family ?? "") === second : e.authors.length === 1);
    if (hits.length > 1) warnings.add(`"${authorText} ${year}" matches ${hits.length} references; left unchanged.`);
    return hits.length === 1 ? hits[0]?.index ?? null : null;
  };
  const found = /* @__PURE__ */ new Map();
  const findByAuthor = (authorText, year, narrative) => {
    const key = `${narrative ? 1 : 0}|${year}|${authorText}`;
    const known = found.get(key);
    if (known !== void 0) return known;
    const index = searchAuthor(authorText, year, narrative);
    found.set(key, index);
    return index;
  };
  const resolveNumeric = (inner) => {
    const items = [];
    for (const part of inner.replace(/\s+/g, "").split(/[,;]/)) {
      const bounds = part.split(/[-–—]/).map(Number);
      const from = bounds[0] ?? 0;
      const to = bounds[bounds.length - 1] ?? from;
      if (bounds.length > 2 || to < from || to - from > 500) return null;
      for (let n = from; n <= to; n += 1) {
        const index = byLabel.get(String(n));
        if (index === void 0) return null;
        items.push({ index, label: String(n) });
      }
    }
    return items;
  };
  const resolveNamed = (inner) => {
    const items = [];
    for (const part of inner.split(";")) {
      const cite2 = part.trim().replace(/\s{2,}/g, " ");
      if (cite2.length > MAX_CITE_PART) return null;
      const m = /^(.+?),?\s+(\d{4}[a-z]?(?:\s*,\s*\d{4}[a-z]?)*)$/.exec(cite2);
      if (!m?.[1] || !m[2]) return null;
      for (const year of m[2].split(/\s*,\s*/)) {
        const index = findByAuthor(m[1], year, false);
        if (index === null) return null;
        items.push({ index, label: `${m[1]} ${year}` });
      }
    }
    return items;
  };
  const usesBrackets = /\[\d+(?:\s*[-–—,;]\s*\d+)*\]/.test(bodyText);
  const cites = [];
  for (const m of bodyText.matchAll(/\[([^[\]]+)\]|\(([^()]+)\)/g)) {
    const isBracket = m[1] !== void 0;
    const inner = (m[1] ?? m[2] ?? "").trim();
    const start = m.index ?? 0;
    let items = null;
    let narrative = false;
    if (NUMERIC_GROUP.test(inner) && (isBracket || !usesBrackets)) items = resolveNumeric(inner);
    if (!items && !isBracket && /^\d{4}[a-z]?$/.test(inner)) {
      const before = bodyText.slice(Math.max(0, start - 120), start);
      const author = new RegExp("(\\p{Lu}[\\p{L}'\u2019-]+(?:\\s+et\\s+al\\.?|\\s+(?:and|&)\\s+\\p{Lu}[\\p{L}'\u2019-]+)?)\\s*$", "u").exec(before)?.[1];
      const index = author ? findByAuthor(author, inner, true) : null;
      if (author && index !== null) {
        items = [{ index, label: `${author} ${inner}` }];
        narrative = true;
      }
    } else if (!items && /\d{4}[a-z]?$/.test(inner)) items = resolveNamed(inner);
    if (items) cites.push({ start, end: start + m[0].length, items, narrative });
    else if (NUMERIC_GROUP.test(inner) && (isBracket || !usesBrackets && !/^\d{4}$/.test(inner)) || new RegExp("^\\p{Lu}.*\\s\\d{4}[a-z]?$", "u").test(inner)) {
      warnings.add(`Citation ${m[0]} could not be matched to the reference list; left unchanged.`);
    }
  }
  const oldLabels = /* @__PURE__ */ new Map();
  for (const { index, label: label2 } of cites.flatMap((c) => c.items)) if (!oldLabels.has(index)) oldLabels.set(index, label2);
  if (cites.length === 0 && entries.length > 0) warnings.add("No in-text citations matching the reference list were found.");
  const uncited = entries.map((_, i) => i).filter((i) => !oldLabels.has(i));
  if (uncited.length > 0) warnings.add(`Not cited in the text: reference ${uncited.map((i) => labels[i] ?? i + 1).join(", ")}.`);
  const sortKeys = entries.map((e) => [
    fold(e.authors[0]?.family ?? e.title),
    fold(e.authors.map((a) => `${a.family} ${a.given}`).join(" ")),
    sourceYear(e),
    fold(e.title)
  ]);
  const compare = (a, b) => {
    for (let k = 0; k < 4; k += 1) {
      const diff = (sortKeys[a]?.[k] ?? "").localeCompare(sortKeys[b]?.[k] ?? "", "en");
      if (diff !== 0) return diff;
    }
    return a - b;
  };
  const order = targetSystem === "citation-sequence" ? [...oldLabels.keys(), ...uncited] : entries.map((_, i) => i).sort(compare);
  const nameYear = targetSystem === "name-year";
  const groupKey = (e) => `${fold(inTextAuthor(e))}|${sourceYear(e)}`;
  const groupSizes = /* @__PURE__ */ new Map();
  for (const e of entries) groupSizes.set(groupKey(e), (groupSizes.get(groupKey(e)) ?? 0) + 1);
  const seen = /* @__PURE__ */ new Map();
  const years = /* @__PURE__ */ new Map();
  const newLabels = /* @__PURE__ */ new Map();
  const convertedReferences = [];
  const mapping = [];
  order.forEach((index, position) => {
    const entry = entries[index];
    if (!entry) return;
    const key = groupKey(entry);
    const nth = seen.get(key) ?? 0;
    seen.set(key, nth + 1);
    const base = nameYear ? sourceYear(entry) : entry.year ?? "";
    const suffix = nameYear && /^\d{4}$/.test(base) && (groupSizes.get(key) ?? 0) > 1 ? String.fromCharCode(97 + nth) : "";
    const year = base ? base + suffix : UNKNOWN_DATE;
    const newLabel = nameYear ? `${inTextAuthor(entry)} ${year}` : String(position + 1);
    years.set(index, year);
    newLabels.set(index, newLabel);
    convertedReferences.push(`${nameYear ? "" : `${position + 1}. `}${formatCse(entry, nameYear, year)}`);
    mapping.push({ oldLabel: oldLabels.get(index) ?? labels[index] ?? String(index + 1), newLabel, key: entry.key });
  });
  const pieces = [];
  let lastChar = "";
  const append = (piece) => {
    pieces.push(piece);
    lastChar = piece.slice(-1) || lastChar;
  };
  let cursor = 0;
  for (const { start, end, items, narrative } of cites) {
    const ids = [...new Set(items.map((i) => i.index))];
    const text = nameYear ? ids.map((i) => (narrative ? years.get(i) : newLabels.get(i)) ?? "").join("; ") : compressNumbers(ids.map((i) => Number(newLabels.get(i))));
    append(bodyText.slice(cursor, start));
    append(`${/[^\s([{]/.test(lastChar) ? " " : ""}(${text})`);
    cursor = end;
  }
  append(bodyText.slice(cursor));
  return { system: targetSystem, convertedBody: pieces.join(""), convertedReferences, mapping, warnings: [...warnings] };
}
var DOI_LINK = /(?:\bdoi:?\s*(?:https?:\/\/(?:dx\.|www\.)?doi\.org\/)?|https?:\/\/(?:dx\.|www\.)?doi\.org\/|(?<![\w/.])(?:dx\.)?doi\.org\/)(10\.\d{4,9}\/\S+)/gi;
var YEAR_MARK = /\((?:\d{4}[a-z]?|n\.d\.|in press)[^)]*\)\.?/i;
var REGION = "[A-Z]{2,3}|(?:[A-Z]\\.){2,3}|England|Scotland|Wales|Ireland|United Kingdom|Canada|Australia|New Zealand|Germany|France|Spain|Italy|(?:The )?Netherlands|Switzerland|Sweden|India|China|Japan";
var BARE_CITY = "New York|London|Boston|Chicago|Cambridge|Oxford|Philadelphia|San Francisco|Los Angeles|Paris|Berlin|Amsterdam|Toronto";
var CITY_PREFIX = new RegExp(`([.?!)][*_]*\\s+)(?:\\p{Lu}[\\p{L}.'\u2019-]*(?:\\s+\\p{L}[\\p{L}.'\u2019-]*){0,3},\\s*(?:${REGION})|${BARE_CITY}):\\s+(?=\\p{Lu})`, "u");
var NO_ISSUE = /,\s*[*_]*\d{1,4}[*_]*,[*_]*\s*(?:pp?\.\s*)?[A-Za-z]?\d+(?:\s*[-–—]\s*[A-Za-z]?\d+)?\s*(?:\.|$)/;
function migrateLine(original, lineNumber) {
  const changes = [];
  let text = original;
  const note = (ruleId, label2, severity, explanation) => {
    changes.push({ ruleId, label: label2, severity, explanation });
  };
  const fix = (next, ruleId, label2, explanation) => {
    if (next !== text) note(ruleId, label2, "fixed", explanation);
    text = next;
  };
  fix(
    text.replace(DOI_LINK, (_m, doi) => `https://doi.org/${doi.replace(/[.,;]+$/, "")}`),
    "APA7-DOI",
    "DOI as URL",
    "APA 7 presents DOIs as https://doi.org/ links with no closing period."
  );
  fix(
    text.replace(/\bRetrieved from:?\s+(?=https?:\/\/|www\.)/gi, ""),
    "APA7-RETRIEVED",
    'Drop "Retrieved from"',
    "APA 7 gives the URL directly unless a retrieval date is needed."
  );
  if (/\bRetrieved\b.*https?:\/\//i.test(text)) {
    note("APA7-RETRIEVED", "Check retrieval statement", "review", "Keep a retrieval date only if the page is designed to change over time.");
  }
  const mark = YEAR_MARK.exec(text);
  if (mark) {
    const split = mark.index + mark[0].length;
    fix(
      text.slice(0, split) + text.slice(split).replace(CITY_PREFIX, "$1"),
      "APA7-CITY",
      "Drop publisher location",
      "APA 7 omits the publisher city, state and country."
    );
    const head = text.slice(0, mark.index);
    fix(
      head.replace(new RegExp("(?:(?<=\\.),?|,)\\s+and\\s+(?=[^,&]+,\\s*\\p{Lu}\\.)", "gu"), ", & ") + text.slice(mark.index),
      "APA7-AMPERSAND",
      "Ampersand before last author",
      'Reference-list authors are joined with "&", not "and".'
    );
    const cut = /\.\s?\.\s?\.|…|\bet al\b/i.exec(head);
    if (cut && (/et al/i.test(cut[0]) || (head.slice(0, cut.index + 1).match(new RegExp(",\\s*\\p{Lu}\\.", "gu")) ?? []).length < 19)) {
      note("APA7-ETAL", "Truncated author list", "review", "APA 7 lists up to 20 authors. Add the omitted names from the source; they were not guessed.");
    }
  }
  const markEnd = mark ? text.indexOf(mark[0]) + mark[0].length : 0;
  if (NO_ISSUE.test(text.slice(Math.max(0, markEnd)))) {
    note("APA7-ISSUE", "Issue number missing", "review", "APA 7 includes the issue number whenever the journal has one. Check the source.");
  }
  const status = changes.some((c) => c.severity === "review") ? "review" : changes.length > 0 ? "fixed" : "unchanged";
  return { lineNumber, original, migrated: text, status, changes };
}
function migrateApa6To7(referencesInput) {
  const lines2 = [];
  const output = referencesInput.split(/\r?\n/).map((raw, i) => {
    if (raw.trim() === "") return raw;
    const line = migrateLine(raw, i + 1);
    lines2.push(line);
    return line.migrated;
  });
  const counts = /* @__PURE__ */ new Map();
  for (const { ruleId } of lines2.flatMap((l) => l.changes)) counts.set(ruleId, (counts.get(ruleId) ?? 0) + 1);
  const countOf = (status) => lines2.filter((l) => l.status === status).length;
  return {
    lines: lines2,
    migratedText: output.join("\n"),
    totalLines: lines2.length,
    fixedCount: countOf("fixed"),
    reviewCount: countOf("review"),
    unchangedCount: countOf("unchanged"),
    ruleSummary: [...counts].map(([ruleId, count]) => ({ ruleId, count }))
  };
}

// ../core/src/lib/tools.ts
var EMOJI_RE = new RegExp("\\p{Extended_Pictographic}", "u");
var JOINING_SCRIPT_RE = new RegExp("\\p{Script=Arabic}|\\p{Script=Syriac}|\\p{Script=Devanagari}|\\p{Script=Bengali}|\\p{Script=Gurmukhi}|\\p{Script=Gujarati}|\\p{Script=Oriya}|\\p{Script=Tamil}|\\p{Script=Telugu}|\\p{Script=Kannada}|\\p{Script=Malayalam}|\\p{Script=Sinhala}", "u");
var RTL_SCRIPT_RE = new RegExp("\\p{Script=Arabic}|\\p{Script=Hebrew}", "u");
var ATTACHED_MARK_RE = new RegExp("\\p{M}|\\p{Emoji_Modifier}", "u");
var REFERENCE_HEADING_RE = /^[\s#*_]*(?:\d{1,2}\.?\s+)?(?:references|works cited|bibliography|reference list)[\s*_:]*$/i;
var YEAR_SRC = String.raw`(?:(?:1[5-9]|20)\d{2}[a-z]?(?![\p{L}\p{N}])|n\.d\.)`;
var NAME_SRC = String.raw`\p{Lu}[\p{L}\p{M}\p{N}'’\-]{0,80}`;
var PARTICLE_SRC = "(?:van|von|der|den|de|del|della|di|da|dos|la|le|al|el|bin|ibn|ter|ten)";
var GAP_SRC = String.raw`[^\S\n]+`;
var PERSON_SRC = `(?:${PARTICLE_SRC}${GAP_SRC}){0,3}${NAME_SRC}(?:${GAP_SRC}(?:(?:of|for|on|the)${GAP_SRC}){0,2}${NAME_SRC}){0,7}`;
var NARRATIVE_SRC = String.raw`(^|[^\p{L}\p{M}\p{N}])` + `(${PERSON_SRC}(?:(?:,${GAP_SRC}${PERSON_SRC}){0,6},?` + String.raw`\s+(?:and|&)\s+` + `${PERSON_SRC})?` + String.raw`(?:,?\s+et\s+al\.?)?)\s?\((` + YEAR_SRC + String.raw`)(?:\s*[,:]\s*([^()]{1,60}))?\)`;
var PARENTHETICAL_PART_RE = new RegExp(
  String.raw`^(?:(.+?)[,\s]+)?(${YEAR_SRC})((?:\s*,\s*${YEAR_SRC})*)(?:\s*[,:]\s*(.+))?$`,
  "u"
);
var AUTHOR_START_RE = new RegExp(String.raw`^(?:${PARTICLE_SRC}\s+){0,3}\p{Lu}`, "u");
var LEADING_PARTICLES_RE = new RegExp(String.raw`^(?:${PARTICLE_SRC}\s+)+`, "u");
var CITATION_PREFIX_RE = /^(?:see also|see|e\.g\.|i\.e\.|cf\.|compare|as cited in|cited in|adapted from|from)[,\s]+/i;
var SENTENCE_OPENERS = new Set(
  "a an i we the this that these those in as by for but while although when since see from both however if and or to with thus also later recently similarly according whereas because after before until compare here then yet so unlike like despite following moreover furthermore additionally consequently therefore finally nevertheless indeed meanwhile notably conversely but now".split(" ")
);
var NON_AUTHOR_WORDS = new Set(
  "january february march april may june july august september october november december jan feb mar apr jun jul aug sep sept oct nov dec spring summer autumn fall winter table figure fig section chapter appendix equation version volume issue".split(" ")
);
function normalizeName(value) {
  return value.normalize("NFD").replace(new RegExp("\\p{M}", "gu"), "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}
function firstWord(value) {
  return normalizeName(value).split(" ")[0] ?? "";
}
function initialsOf(value) {
  const words = value.split(/[\s-]+/).filter((word) => new RegExp("^\\p{Lu}", "u").test(word));
  if (words.length < 2 || words.length > 12) return "";
  return normalizeName(words.map((word) => word.charAt(0)).join(""));
}
function splitAuthors(author) {
  return author.replace(/\[[^\]]*\]/g, " ").replace(/,?\s+et\s+al\.?/giu, " ").replace(/['’]s(?=\s|,|$)/gu, "").split(/\s*[,&]\s*|\s+and\s+/u).map((name) => name.trim()).filter((name) => name !== "" && !new RegExp("^(?:\\p{Lu}\\.?[\\s-]*){1,3}$", "u").test(name) || new RegExp("^\\p{Lu}{2,}$", "u").test(name)).map(normalizeName).filter((name) => name !== "");
}
function makeCitation(author, year, locator, narrative, index, end) {
  const names = splitAuthors(author);
  const first = names[0];
  if (first === void 0) return null;
  const others = names.slice(1);
  const tail = locator === "" ? year : `${year}, ${locator}`;
  return {
    label: narrative ? `${author} (${tail})` : `(${author}, ${tail})`,
    author,
    year,
    locator,
    first,
    others,
    key: [first, ...others, year].join("|"),
    index,
    end
  };
}
function isPlausibleAuthor(author) {
  return AUTHOR_START_RE.test(author) && !/[=<>%$£€]/.test(author) && author.split(/\s+/).length <= 14 && !NON_AUTHOR_WORDS.has(firstWord(author));
}
function extractAuthorYear(text) {
  const found = [];
  for (const match of text.matchAll(/\(([^()]{4,400})\)/g)) {
    const inner = match[1] ?? "";
    const start = match.index ?? 0;
    const end = start + match[0].length;
    let carriedAuthor = "";
    for (const rawPart of inner.split(";")) {
      const part = rawPart.replace(/\s+/g, " ").trim().replace(CITATION_PREFIX_RE, "");
      const parsed = PARENTHETICAL_PART_RE.exec(part);
      if (parsed === null) continue;
      const writtenAuthor = (parsed[1] ?? "").replace(/[,\s]+$/, "");
      if (writtenAuthor !== "" && !isPlausibleAuthor(writtenAuthor)) continue;
      const author = writtenAuthor === "" ? carriedAuthor : writtenAuthor;
      if (author === "") continue;
      carriedAuthor = author;
      const extraYears = (parsed[3] ?? "").split(",").map((year) => year.trim()).filter((year) => year !== "");
      const years = [parsed[2] ?? "", ...extraYears];
      years.forEach((year, i) => {
        const locator = i === years.length - 1 ? (parsed[4] ?? "").trim() : "";
        const citation = makeCitation(author, year, locator, false, start, end);
        if (citation !== null) found.push(citation);
      });
    }
  }
  for (const match of text.matchAll(new RegExp(NARRATIVE_SRC, "gu"))) {
    const rawAuthor = match[2] ?? "";
    let author = rawAuthor;
    for (; ; ) {
      const opener = new RegExp("^(\\p{L}+),?\\s+", "u").exec(author);
      if (opener === null || !SENTENCE_OPENERS.has((opener[1] ?? "").toLowerCase())) break;
      author = author.slice(opener[0].length);
    }
    const word = firstWord(author);
    if (SENTENCE_OPENERS.has(word) || NON_AUTHOR_WORDS.has(word)) continue;
    const start = (match.index ?? 0) + (match[1] ?? "").length + (rawAuthor.length - author.length);
    const end = (match.index ?? 0) + match[0].length;
    const display = author.replace(/\s+/g, " ").replace(/['’]s$/u, "");
    const citation = makeCitation(
      display,
      match[3] ?? "",
      (match[4] ?? "").trim(),
      true,
      start,
      end
    );
    if (citation !== null) found.push(citation);
  }
  return found.sort((a, b) => a.index - b.index);
}
function extractNumeric(text) {
  const found = [];
  for (const match of text.matchAll(/\[(\d{1,3}(?:\s*[-–,;]\s*\d{1,3})*)\]/g)) {
    const numbers = [];
    for (const part of (match[1] ?? "").split(/[,;]/)) {
      const bounds = part.split(/[-–]/).map((value) => Number.parseInt(value.trim(), 10));
      const from = bounds[0];
      const to = bounds[bounds.length - 1];
      if (from === void 0 || to === void 0) continue;
      if (to < from) {
        numbers.push(from, to);
        continue;
      }
      for (let n = from; n <= to; n += 1) numbers.push(n);
    }
    const index = match.index ?? 0;
    found.push({ text: match[0], numbers, index, end: index + match[0].length });
  }
  return found;
}
function parseReference2(line) {
  const raw = line.trim();
  const numbered = /^(?:\[(\d{1,3})\]|(\d{1,3})[.)])\s*/.exec(raw);
  const numberText = numbered?.[1] ?? numbered?.[2];
  const body = raw.slice(numbered?.[0].length ?? 0).replace(/^[-*•]\s+/, "").replace(/https?:\/\/\S+/g, " ");
  const inParens = new RegExp(String.raw`\((${YEAR_SRC})[^)]*\)`, "u").exec(body);
  const bareYears = Array.from(
    body.matchAll(new RegExp(String.raw`(^|[^\p{L}\p{N}])(${YEAR_SRC})`, "gu"))
  );
  const parenYear = inParens?.[1];
  const years = parenYear !== void 0 ? [parenYear] : bareYears.map((match) => match[2] ?? "").filter((year) => year !== "");
  const headEnd = inParens?.index ?? bareYears[0]?.index ?? 200;
  const head = body.slice(0, Math.max(headEnd, 1));
  const segment = head.split(",")[0] ?? "";
  const aliases = [];
  const initials = initialsOf(segment.split(/\.\s/)[0] ?? "");
  if (initials !== "") aliases.push(initials);
  const bracketed = new RegExp("[[(](\\p{Lu}{2,10})[\\])]", "u").exec(head)?.[1];
  if (bracketed !== void 0) aliases.push(normalizeName(bracketed));
  return {
    raw,
    number: numberText === void 0 ? null : Number.parseInt(numberText, 10),
    authorKey: normalizeName(segment.replace(/[[(].*$/u, "")),
    aliases,
    headKey: normalizeName(head),
    years
  };
}
function sameYear(a, b) {
  if (a === b) return true;
  const suffix = /[a-z]$/;
  if (suffix.test(a) && suffix.test(b)) return false;
  return a.replace(suffix, "") === b.replace(suffix, "");
}
function authorMatches(citation, reference) {
  const { authorKey, aliases } = reference;
  if (authorKey === "") return false;
  for (const name of [citation.first, normalizeName(citation.author)]) {
    if (authorKey === name || authorKey.startsWith(`${name} `) || aliases.includes(name)) {
      return true;
    }
  }
  const words = citation.first.split(" ");
  const looseForms = [
    words[words.length - 1] ?? "",
    citation.first.replace(LEADING_PARTICLES_RE, ""),
    initialsOf(citation.author)
  ];
  return looseForms.some((form) => form !== "" && form === authorKey);
}
function yearDistance(a, b) {
  const left = Number.parseInt(a, 10);
  const right = Number.parseInt(b, 10);
  return Number.isNaN(left) || Number.isNaN(right) ? 9999 : Math.abs(left - right);
}
function splitReferences2(text) {
  const lines2 = text.split(/\r?\n/);
  let heading = -1;
  lines2.forEach((line, i) => {
    if (REFERENCE_HEADING_RE.test(line)) heading = i;
  });
  if (heading === -1) return { body: text, references: null };
  return {
    body: lines2.slice(0, heading).join("\n"),
    references: lines2.slice(heading + 1).filter((line) => line.trim() !== "").map(parseReference2)
  };
}
function checkCitations(bodyAndRefs, style = "auto") {
  const split = splitReferences2(bodyAndRefs);
  const references = split.references ?? [];
  const authorYear = extractAuthorYear(split.body);
  const numeric = extractNumeric(split.body);
  let detectedStyle;
  if (style !== "auto") {
    detectedStyle = style;
  } else if (authorYear.length === 0 && numeric.length === 0) {
    const numberedCount = references.filter((entry) => entry.number !== null).length;
    detectedStyle = numberedCount * 2 > references.length ? "numeric" : "author-year";
  } else {
    detectedStyle = numeric.length > authorYear.length ? "numeric" : "author-year";
  }
  const matched = [];
  const missingReference = [];
  const yearMismatch = [];
  const used = /* @__PURE__ */ new Set();
  let inTextCount = 0;
  if (detectedStyle === "numeric") {
    const hasNumbers = references.some((entry) => entry.number !== null);
    const byNumber = /* @__PURE__ */ new Map();
    references.forEach((entry, i) => {
      const number = hasNumbers ? entry.number : i + 1;
      if (number !== null && !byNumber.has(number)) byNumber.set(number, entry);
    });
    const seen = /* @__PURE__ */ new Set();
    for (const citation of numeric) {
      inTextCount += citation.numbers.length;
      for (const number of citation.numbers) {
        if (seen.has(number)) continue;
        seen.add(number);
        const reference = byNumber.get(number);
        if (reference === void 0) {
          missingReference.push(`[${number}]`);
        } else {
          used.add(reference);
          matched.push({ citation: `[${number}]`, reference: reference.raw });
        }
      }
    }
  } else {
    inTextCount = authorYear.length;
    const unique = /* @__PURE__ */ new Map();
    for (const citation of authorYear) {
      if (!unique.has(citation.key)) unique.set(citation.key, citation);
    }
    const unresolved = [];
    for (const citation of unique.values()) {
      let best;
      let bestScore = -1;
      for (const reference of references) {
        if (!reference.years.some((year) => sameYear(year, citation.year))) continue;
        if (!authorMatches(citation, reference)) continue;
        const score = citation.others.filter((name) => reference.headKey.includes(name)).length;
        if (score > bestScore) {
          best = reference;
          bestScore = score;
        }
      }
      if (best === void 0) {
        unresolved.push(citation);
      } else {
        used.add(best);
        matched.push({ citation: citation.label, reference: best.raw });
      }
    }
    const claimed = new Set(used);
    for (const citation of unresolved) {
      const closest = references.filter((entry) => !claimed.has(entry) && authorMatches(citation, entry)).sort(
        (a, b) => yearDistance(citation.year, a.years[0] ?? "") - yearDistance(citation.year, b.years[0] ?? "")
      )[0];
      if (closest === void 0) {
        missingReference.push(citation.label);
      } else {
        used.add(closest);
        yearMismatch.push({
          citation: citation.label,
          reference: closest.raw,
          citedYear: citation.year,
          refYear: closest.years[0] ?? "no year found"
        });
      }
    }
  }
  return {
    detectedStyle,
    hasReferencesSection: split.references !== null,
    inTextCount,
    referenceCount: references.length,
    matched,
    missingReference,
    neverCited: references.filter((entry) => !used.has(entry)).map((entry) => entry.raw),
    yearMismatch
  };
}
var NUM_SRC = String.raw`(?<!\d|\d[.,])\d+(?:[.,]\d+)*`;
var UNIT_SRC = [
  "\xB0\\s?[CF]",
  "\xB0",
  "km\\/h",
  "m\\/s",
  "kg",
  "mg",
  "[\xB5\u03BC]g",
  "mcg",
  "ng",
  "g",
  "km",
  "cm",
  "mm",
  "nm",
  "[\xB5\u03BC]m",
  "m",
  "mL",
  "dL",
  "L",
  "mmHg",
  "kPa",
  "kHz",
  "MHz",
  "GHz",
  "Hz",
  "kWh",
  "MWh",
  "GWh",
  "TWh",
  "kW",
  "MW",
  "GW",
  "W",
  "V",
  "kcal",
  "kJ",
  "MJ",
  "ppm",
  "ppb",
  "mph",
  "ms",
  "KB",
  "MB",
  "GB",
  "TB",
  "h",
  "tonnes?",
  "tons?",
  "miles?",
  "feet",
  "foot",
  "inch(?:es)?",
  "(?:kilo|centi|milli)?met(?:er|re)s?",
  "(?:milli)?lit(?:er|re)s?",
  "(?:kilo|milli|micro)?grams?",
  "calories?",
  "degrees?",
  "milliseconds?",
  "seconds?",
  "minutes?",
  "hours?",
  "days?",
  "weeks?",
  "months?",
  "years?",
  "decades?",
  "centur(?:y|ies)",
  "adults?",
  "children",
  "participants?",
  "patients?",
  "people",
  "persons?",
  "students?",
  "teachers?",
  "women",
  "men",
  "respondents?",
  "volunteers?",
  "subjects?",
  "households?",
  "employees?",
  "users?",
  "countries",
  "cities",
  "schools?",
  "hospitals?",
  "studies",
  "trials?",
  "cases?",
  "deaths?",
  "samples?",
  "items?",
  "words?",
  "pages?",
  "times",
  "points?"
].join("|");

// src/io.ts
import { randomUUID } from "node:crypto";
import { constants, createReadStream } from "node:fs";
import { access, open, realpath, rename, rm, stat } from "node:fs/promises";
import path from "node:path";
import process from "node:process";
var MAX_INPUT_BYTES = 2 * 1024 * 1024;
var CliError = class extends Error {
  constructor(exitCode, code, message, hint) {
    super(message);
    this.exitCode = exitCode;
    this.code = code;
    this.hint = hint;
  }
};
var errorCode = (error) => error instanceof Error && "code" in error ? String(error.code) : "unknown error";
async function readCapped(stream, label2) {
  const chunks = [];
  let size = 0;
  for await (const data of stream) {
    const chunk = Buffer.isBuffer(data) ? data : Buffer.from(String(data));
    size += chunk.length;
    if (size > MAX_INPUT_BYTES) throw new CliError(2, "INPUT_TOO_LARGE", `${label2} is larger than 2 MB.`, "Split the text by section.");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}
async function readFileCapped(file) {
  try {
    if ((await stat(file)).isDirectory()) {
      throw new CliError(2, "NOT_A_FILE", `${file} is a directory.`, "Pass one file at a time.");
    }
    return await readCapped(createReadStream(file), file);
  } catch (error) {
    if (error instanceof CliError) throw error;
    const code = errorCode(error);
    if (code === "ENOENT") throw new CliError(2, "FILE_NOT_FOUND", `${file} does not exist.`, "Check the path.");
    throw new CliError(2, "UNREADABLE_FILE", `Cannot read ${file} (${code}).`, "Check the path and its permissions.");
  }
}
var Inputs = class {
  constructor(usage) {
    this.usage = usage;
  }
  #stdinUsed = false;
  async read(file, { keepBom = false, allowEmpty = false } = {}) {
    const label2 = file === "-" ? "stdin" : file;
    const bytes = file === "-" ? await this.#readStdin() : await readFileCapped(file);
    let text;
    try {
      text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: keepBom }).decode(bytes);
    } catch {
      throw new CliError(2, "INVALID_UTF8", `${label2} is not valid UTF-8.`, "Convert the file to UTF-8 first.");
    }
    if (text === "" && !allowEmpty) {
      throw new CliError(2, "EMPTY_INPUT", `${label2} is empty.`, "Check that the previous command or path produced text.");
    }
    return text;
  }
  #readStdin() {
    if (this.#stdinUsed) throw new CliError(2, "STDIN_USED_TWICE", 'Only one input can be "-".', "Pass a file for the other input.");
    this.#stdinUsed = true;
    if (process.stdin.isTTY) {
      throw new CliError(2, "STDIN_IS_TERMINAL", "No input: pass a file or pipe text to stdin.", `Usage:
${this.usage}`);
    }
    return readCapped(process.stdin, "stdin");
  }
};
async function replaceFile(file, text) {
  let temporary;
  try {
    const target = await realpath(file);
    await access(target, constants.W_OK);
    const { mode } = await stat(target);
    temporary = path.join(path.dirname(target), `.${path.basename(target)}.${randomUUID()}.tmp`);
    const handle = await open(temporary, "wx", 384);
    try {
      await handle.writeFile(text, "utf8");
      await handle.chmod(mode & 4095);
      await handle.sync();
    } finally {
      await handle.close();
    }
    await rename(temporary, target);
  } catch (error) {
    if (temporary !== void 0) await rm(temporary, { force: true });
    throw new CliError(3, "WRITE_FAILED", `Cannot write ${file} (${errorCode(error)}).`, "The file was not changed. Check its permissions.");
  }
}

// src/engine.ts
var EXTREME_RUN = /\s{301}|[\p{L}-]{301}|[.!?,]{301}/u;
var direct = (_name, _input, texts, engine) => {
  if (texts.some((text) => EXTREME_RUN.test(text))) {
    throw new CliError(2, "EXTREME_RUN", "The input has more than 300 letters, spaces or punctuation marks in a row.", "Remove encoded data, filler or divider lines and try again.");
  }
  return engine();
};

// src/run.ts
import process2 from "node:process";
import { parseArgs } from "node:util";
var GLOBAL_OPTIONS = {
  json: { type: "boolean" },
  quiet: { type: "boolean" },
  help: { type: "boolean", short: "h" },
  version: { type: "boolean" }
};
var usageError = (message, hint) => new CliError(2, "USAGE", message, hint);
function choice(values, name, allowed) {
  const value = values[name];
  if (value === void 0) return void 0;
  const match = allowed.find((entry) => entry === value);
  if (match === void 0) throw usageError(`--${name} must be one of: ${allowed.join(", ")}.`, `Example: --${name} ${allowed[0] ?? ""}`);
  return match;
}
var plural = (count, noun) => `${count} ${noun}${count === 1 ? "" : "s"}`;
function editMode(values, file) {
  if (values["check"] && values["write"]) throw usageError("--check and --write cannot be combined.", "Use one of them.");
  if (values["write"] && file === "-") throw usageError("--write needs a file, not stdin.", "Pass a file path.");
  if (values["check"]) return "check";
  return values["write"] ? "write" : "print";
}
function programHelp({ name, version: version2, about, commands }) {
  const width = Math.max(...commands.map((command) => command.name.length));
  return `${name} ${version2}: ${about}

USAGE
  ${name} <command> [options]

COMMANDS
${commands.map((command) => `  ${command.name.padEnd(width)}  ${command.about}`).join("\n")}

GLOBAL OPTIONS
  --json     print one ghostize.result/v1 object on stdout, errors included
  --quiet    print no report for a check; use the exit code
  --version  print the version
  --help     print help; also works after a command

EXIT CODES
  0 nothing to fix   1 findings to review   2 bad command or input   3 internal error

FILE may be - for stdin. Input must be UTF-8, up to 2 MB.
`;
}
var commandHelp = (program, { about, usage, details }) => `${about}. Runs locally. No network.

USAGE
${usage}

${details}
`.replaceAll(/\bghostize (?=[a-z])/gu, `${program.name} `);
function parse(command, args) {
  const options = { ...GLOBAL_OPTIONS, ...command.options };
  try {
    const { values, positionals } = parseArgs({ args: [...args], options, allowPositionals: true, strict: true });
    return { values, positionals };
  } catch (error) {
    const message = error instanceof Error ? error.message.split(/\. |\n/u)[0] ?? "" : String(error);
    throw usageError(`${message.replace(/\.$/u, "")}.`, `Run: ghostize ${command.name} --help`);
  }
}
async function execute(program, argv, json) {
  const at = argv.findIndex((arg) => !arg.startsWith("-") || arg === "--");
  const command = program.commands.find(({ name }) => name === argv[at]);
  const envelope = (tool, exitCode, body) => `${JSON.stringify({ schema: "ghostize.result/v1", tool, version: program.version, ok: exitCode === 0, exitCode, ...body }, null, 2)}
`;
  const print = (stdout) => ({ exitCode: 0, stdout, stderr: "" });
  try {
    if (!command) {
      if (at === -1 && (argv.includes("--help") || argv.includes("-h"))) return print(programHelp(program));
      if (at === -1 && argv.includes("--version")) return print(`${program.version}
`);
      const names = program.commands.map(({ name }) => name).join(", ");
      if (at !== -1) throw usageError(`Unknown command: ${argv[at] ?? ""}.`, `Commands: ${names}.`);
      throw usageError("A command is required.", `Commands: ${names}. Run: ghostize --help`);
    }
    const { values, positionals } = parse(command, argv.filter((_, i) => i !== at));
    if (values["help"]) return print(commandHelp(program, command));
    if (values["version"]) return print(`${program.version}
`);
    if (positionals.length > (command.acceptsFile ? 1 : 0)) {
      throw usageError(
        `Unexpected argument: ${positionals.at(-1) ?? ""}.`,
        command.acceptsFile ? "Pass one file at a time." : `Run: ghostize ${command.name} --help`
      );
    }
    const outcome = await command.run(values, positionals[0] ?? "-", new Inputs(command.usage));
    if (!outcome) return print("");
    const { exitCode, summary, findings, result, text, isReport, notes = [] } = outcome;
    if (json) return { exitCode, stdout: envelope(command.name, exitCode, { summary, findings, result, error: null }), stderr: "" };
    const quiet = values["quiet"] === true;
    return {
      exitCode,
      stdout: quiet && isReport ? "" : text,
      stderr: quiet ? "" : notes.map((note) => `${note}
`).join("")
    };
  } catch (error) {
    const known = error instanceof CliError ? error : new CliError(3, "INTERNAL_ERROR", `Unexpected failure: ${error instanceof Error ? error.message : String(error)}`, "Report this at https://github.com/ghostize-labs/skills/issues without confidential text.");
    const { exitCode, code, message } = known;
    const hint = known.hint.replaceAll(/\bghostize (?=[a-z-])/gu, `${program.name} `);
    if (json) {
      const body = { summary: message, findings: [], result: null, error: { code, message, hint } };
      return { exitCode, stdout: envelope(command?.name ?? "ghostize", exitCode, body), stderr: "" };
    }
    return { exitCode, stdout: "", stderr: `${command?.name ?? program.name}: ${message}
${hint}
` };
  }
}
async function main(program) {
  process2.stdout.on("error", () => process2.exit());
  const argv = process2.argv.slice(2);
  const end = argv.indexOf("--");
  const { exitCode, stdout, stderr } = await execute(program, argv, (end === -1 ? argv : argv.slice(0, end)).includes("--json"));
  process2.exitCode = exitCode;
  if (stdout !== "") process2.stdout.write(stdout);
  if (stderr !== "") process2.stderr.write(stderr);
}

// src/citation-commands.ts
var FORMATS = ["ieee", "chicago-notes", "chicago-author-date", "cse-sequence", "cse-name", "cse-name-year"];
var STYLES = ["auto", "author-year", "numeric"];
var CSE_SYSTEMS = { "cse-sequence": "citation-sequence", "cse-name": "citation-name", "cse-name-year": "name-year" };
var MAX_CSE_CHARS = 5e5;
var lines = (values) => values.map((value) => `${value}
`).join("");
var formatWarning = (message) => ({ code: "FORMAT_WARNING", severity: "warning", message });
function citedKeys(body, keys) {
  const known = new Set(keys);
  const found = [];
  for (const { index, 1: list = "" } of body.matchAll(/\\[a-zA-Z]*cite[a-zA-Z]*\*?(?:\[[^\]]*\])*\{([^}]+)\}/gu)) {
    list.split(",").forEach((key, i) => found.push({ at: index + i / 1e3, key: key.trim() }));
  }
  const brackets = [...body.matchAll(/\[[^\][]*@[^\][]*\]/gu)].map(({ index, 0: text }) => [index, index + text.length]);
  for (const { index, 1: key = "" } of body.matchAll(/(?<![\p{L}\p{N}._])@([\p{L}\p{N}_][\p{L}\p{N}_:.-]*[\p{L}\p{N}_]|[\p{L}\p{N}_])/gu)) {
    if (known.has(key) || brackets.some(([start, end]) => index > start && index < end)) found.push({ at: index, key });
  }
  if (found.length > 0) return found.sort((a, b) => a.at - b.at).map(({ key }) => key);
  return [...body.matchAll(/\[(\d{1,4}(?:\s*[-–,]\s*\d{1,4})*)\]/gu)].flatMap(
    ({ 1: group = "" }) => group.split(",").flatMap((part) => {
      const [first = 0, last = first] = part.split(/[-–]/u).map(Number);
      return keys.slice(Math.max(0, first - 1), last);
    })
  );
}
function check(text, style) {
  const { missingReference, neverCited, yearMismatch, hasReferencesSection } = checkCitations(text, style);
  const findings = [
    ...missingReference.map((citation) => ({
      code: "CITE_MISSING_REFERENCE",
      severity: "error",
      message: `${citation} has no entry in the reference list.`,
      before: citation
    })),
    ...yearMismatch.map(({ citation, reference, citedYear, refYear }) => ({
      code: "CITE_YEAR_MISMATCH",
      severity: "error",
      message: `${citation} says ${citedYear}, but the reference says ${refYear}.`,
      before: citedYear,
      after: refYear,
      reference
    })),
    ...neverCited.map((reference) => ({
      code: "CITE_NEVER_CITED",
      severity: "error",
      message: `Never cited: ${reference}`,
      reference
    }))
  ];
  const summary = `${missingReference.length} missing, ${neverCited.length} never cited, ${plural(yearMismatch.length, "year mismatch").replace(/hs$/u, "hes")}`;
  return {
    exitCode: findings.length > 0 ? 1 : 0,
    summary,
    findings,
    result: { missingReference, neverCited, yearMismatch },
    text: `cite: ${summary}
${lines(findings.map(({ message }) => `  ${message}`))}`,
    isReport: true,
    notes: hasReferencesSection ? [] : ['cite: no reference list found. It needs its own heading, such as "References".']
  };
}
function format(body, references, target, evaluate) {
  const outcome = (result, findings, formatted, extraNotes = []) => {
    const errors = findings.filter(({ severity }) => severity === "error").length;
    return {
      exitCode: errors > 0 ? 1 : 0,
      summary: `${plural(errors, "error")}, ${plural(findings.length - errors, "warning")}`,
      findings,
      result,
      text: formatted,
      isReport: false,
      notes: [...findings.map(({ code, severity, message }) => `${severity} ${code}: ${message}`), ...extraNotes]
    };
  };
  switch (target) {
    case "ieee": {
      const result = evaluate("lint_ieee_references", { body, references }, [body, references], () => {
        const { formattedList, issues, errorCount, warningCount } = buildAndLintIeee(body, references);
        return { formattedList, issues, errorCount, warningCount };
      });
      const findings = result.issues.map(({ severity, code, message, refKey }) => ({
        code,
        severity,
        message,
        ...refKey === void 0 ? {} : { reference: refKey }
      }));
      return outcome(result, findings, lines(result.formattedList));
    }
    case "chicago-notes":
    case "chicago-author-date": {
      const notesMode = target === "chicago-notes";
      const keys = parseReferenceLines(references).map(({ key }) => key);
      const cited = citedKeys(body, keys);
      const citationOrder = cited.length > 0 ? cited : keys;
      const mode = notesMode ? "notes-bib" : "author-date";
      const build = () => {
        const { sequence: sequence2, bibliography: bibliography2, authorDateCites: authorDateCites2, warnings: warnings2 } = buildChicagoTurabian(references, citationOrder, mode);
        return { sequence: sequence2, bibliography: bibliography2, authorDateCites: authorDateCites2, warnings: warnings2 };
      };
      const fits = citationOrder.length <= 1e3 && citationOrder.every((key) => key !== "" && key.length <= 200);
      const result = (fits ? evaluate : direct)(
        "format_chicago_references",
        { references, citationOrder, mode },
        [references, ...citationOrder],
        build
      );
      const { sequence, bibliography, authorDateCites, warnings } = result;
      const citations = notesMode ? sequence.map(({ noteNumber, noteText }) => `${noteNumber}. ${noteText}`) : authorDateCites;
      return outcome(
        result,
        warnings.map(formatWarning),
        `${lines(citations)}
${lines(bibliography)}`,
        cited.length > 0 ? [] : ["cite: no \\cite{key}, [@key] or [1] citations found, so each reference is used once, in list order."]
      );
    }
    default: {
      if (body.length + references.length > MAX_CSE_CHARS) {
        throw new CliError(2, "INPUT_TOO_LARGE", "CSE conversion accepts up to 500,000 characters in total.", "Split the text by section.");
      }
      const system = CSE_SYSTEMS[target];
      const result = evaluate("convert_cse_references", { body, references, system }, [body, references], () => {
        const { convertedBody, convertedReferences, mapping, warnings } = convertCseSystem(body, references, system);
        return { convertedBody, convertedReferences, mapping, warnings };
      });
      return outcome(result, result.warnings.map(formatWarning), lines(result.convertedReferences));
    }
  }
}
var cite = (evaluate) => ({
  name: "cite",
  about: "Match citations with references, or format a reference list",
  usage: `  ghostize cite [FILE|-] [--style auto|author-year|numeric] [--json]
  ghostize cite [FILE|-] --format FORMAT --references FILE [--json]`,
  details: `FORMAT      ieee, chicago-notes, chicago-author-date, cse-sequence, cse-name, cse-name-year
REFERENCES  BibTeX, or one reference per line
CHECKS      citations without a reference, references never cited, year mismatches
NOT CHECKED whether a source exists or supports the claim

Without --format, FILE must include the list under a heading such as "References".
With --format, stdout gets the formatted list and stderr gets the issues. For CSE,
the converted text is in result.convertedBody with --json.

EXIT CODES
  0 nothing to fix   1 citation problems, or IEEE errors
  2 bad input        3 internal error

EXAMPLE
  ghostize cite paper.md --json`,
  options: { style: { type: "string" }, format: { type: "string" }, references: { type: "string" } },
  acceptsFile: true,
  run: async (values, file, inputs) => {
    const style = choice(values, "style", STYLES);
    const target = choice(values, "format", FORMATS);
    const { references } = values;
    if (target === void 0) {
      if (references !== void 0) throw usageError("--references needs --format.", "Example: --format ieee --references refs.bib");
      return check(await inputs.read(file), style ?? "auto");
    }
    if (style !== void 0) throw usageError("--style cannot be combined with --format.", "Remove --style.");
    if (typeof references !== "string") throw usageError("--format needs --references FILE.", "Example: --format ieee --references refs.bib");
    return format(await inputs.read(file), await inputs.read(references), target, evaluate);
  }
});
var apa7 = {
  name: "apa7",
  about: "Migrate an APA 6 reference list to APA 7",
  usage: "  ghostize apa7 [FILE|-] [--check | --write] [--json]",
  details: `INPUT       a reference list only, one reference per line
MODES       default prints the migrated list; --check only reports; --write edits FILE
CHANGES     DOI links, publisher locations, "Retrieved from", ampersands
REVIEW      shortened author lists and missing issue numbers are reported, never guessed

EXIT CODES
  0 nothing to do, or migration finished   1 --check found lines to fix or review
  2 bad input                              3 internal error

EXAMPLE
  ghostize apa7 --check references.txt --json`,
  options: { check: { type: "boolean" }, write: { type: "boolean" } },
  acceptsFile: true,
  run: async (values, file, inputs) => {
    const mode = editMode(values, file);
    const text = await inputs.read(file);
    const { migratedText, lines: migrated, fixedCount, reviewCount } = migrateApa6To7(text);
    const findings = migrated.flatMap(
      ({ lineNumber, original, migrated: after, changes }) => changes.map(({ ruleId, severity, label: label2, explanation }) => ({
        code: ruleId,
        severity: severity === "fixed" ? "error" : "warning",
        message: `Line ${lineNumber}: ${label2}. ${explanation}`,
        line: lineNumber,
        before: original,
        ...severity === "fixed" ? { after } : {}
      }))
    );
    const output = /\r\n/u.test(text) && !/(?<!\r)\n/u.test(text) ? migratedText.replaceAll("\n", "\r\n") : migratedText;
    if (mode === "write" && output !== text) await replaceFile(file, output);
    const summary = `${plural(fixedCount, "line")} ${mode === "check" ? "to fix" : "fixed"}, ${reviewCount} to review`;
    const messages = findings.map(({ message }) => `  ${message}`);
    return {
      exitCode: mode === "check" && findings.length > 0 ? 1 : 0,
      summary,
      findings,
      result: { migratedText, lines: migrated, fixedCount, reviewCount },
      ...mode === "check" ? { text: `apa7: ${summary}
${lines(messages)}`, isReport: true } : { text: mode === "write" ? "" : output, isReport: false, notes: [`apa7: ${summary}`, ...messages] }
    };
  }
};

// src/citation-lint.ts
await main({
  name: "citation_lint.mjs",
  version,
  about: "check citations and reference lists. Runs locally.",
  commands: [cite(direct), apa7]
});
