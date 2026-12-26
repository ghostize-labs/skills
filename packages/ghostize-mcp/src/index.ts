#!/usr/bin/env node
/**
 * @ghostize/mcp: a zero-dependency MCP server over stdio (JSON-RPC 2.0).
 *
 * Network use: none by default. Only `humanize_text` contacts a server, and it
 * is listed and callable only when GHOSTIZE_API_KEY is set.
 *
 * stdout carries protocol messages only.
 */

const SERVER_NAME = "ghostize-mcp";
const SERVER_VERSION = "0.1.0";
const PROTOCOL_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"] as const;

const API_URL = "https://api.ghostize.com/v1/humanize";
const API_TIMEOUT_MS = 90_000;
const API_KEY = process.env.GHOSTIZE_API_KEY?.trim() ?? "";

const MAX_TEXT_LENGTH = 200_000;
const MAX_REPORTED_SENTENCES = 100;

type JsonObject = Record<string, unknown>;
type RequestId = string | number;

/** A protocol-level failure, returned as a JSON-RPC error. */
class RpcError extends Error {
  constructor(
    readonly code: number,
    message: string,
  ) {
    super(message);
  }
}

/** A tool-level failure, returned as a result with `isError: true`. */
class ToolError extends Error {}

function isObject(value: unknown): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

// ---------------------------------------------------------------------------
// Input validation
// ---------------------------------------------------------------------------

function readText(args: JsonObject, name: string): string {
  const value = args[name];
  if (typeof value !== "string" || value.trim() === "") {
    throw new ToolError(`"${name}" must be a non-empty string.`);
  }
  if (value.length > MAX_TEXT_LENGTH) {
    throw new ToolError(`"${name}" is longer than ${MAX_TEXT_LENGTH} characters. Split it and try again.`);
  }
  return value;
}

function readLocale(args: JsonObject): string | undefined {
  const value = args["locale"];
  if (value === undefined || value === null || value === "") return undefined;
  if (typeof value !== "string") throw new ToolError(`"locale" must be a string such as "en" or "fr".`);
  try {
    const canonical = Intl.getCanonicalLocales(value)[0];
    if (canonical !== undefined) return canonical;
  } catch {
    // Reported below.
  }
  throw new ToolError(`"${value}" is not a valid locale. Use a tag such as "en" or "fr".`);
}

function baseLanguage(locale: string): string {
  return locale.split("-")[0]?.toLowerCase() ?? locale;
}

// ---------------------------------------------------------------------------
// Invisible Unicode
// ---------------------------------------------------------------------------

const EMOJI_UNIT = String.raw`\p{Extended_Pictographic}(?:\p{Emoji_Modifier}|[\uFE0E\uFE0F])?`;

const JOINING_SCRIPTS = [
  "Arabic", "Syriac", "Mongolian", "Devanagari", "Bengali", "Gurmukhi", "Gujarati", "Oriya",
  "Tamil", "Telugu", "Kannada", "Malayalam", "Sinhala", "Khmer", "Myanmar",
]
  .map((script) => String.raw`\p{Script=${script}}`)
  .join("");

/** Sequences in which an invisible character changes what the reader sees. */
const KEEP = [
  // Subdivision flags, such as Scotland.
  String.raw`\u{1F3F4}[\u{E0030}-\u{E0039}\u{E0061}-\u{E007A}]{1,7}\u{E007F}`,
  // Keycaps, such as 1️⃣.
  String.raw`[0-9#*]\uFE0F\u20E3`,
  // Emoji, including ZWJ sequences such as families and professions.
  String.raw`${EMOJI_UNIT}(?:\u200D${EMOJI_UNIT})*`,
  // Joiners that control letter shapes in Persian, Hindi and similar scripts.
  String.raw`(?<=[${JOINING_SCRIPTS}])[\u200C\u200D]`,
  // Variation selectors for Han and Mongolian glyphs.
  String.raw`\p{Script=Han}[\uFE00-\uFE02\u{E0100}-\u{E01EF}]`,
  String.raw`\p{Script=Mongolian}[\u180B-\u180F]`,
].join("|");

const STRIP = String.raw`[\u00AD\u034F\u061C\u180B-\u180F\u200B-\u200F\u202A-\u202E\u2060-\u206F\u3164\uFE00-\uFE0F\uFEFF\uFFA0\uFFF9-\uFFFB\u{1D173}-\u{1D17A}\u{E0000}-\u{E0FFF}]`;
const SPACE = String.raw`[\u00A0\u2000-\u200A\u202F\u205F]`;

const UNICODE_SCAN = new RegExp(`(${KEEP})|(${STRIP})|(${SPACE})`, "gu");
const IS_INVISIBLE = new RegExp(`^${STRIP}$`, "u");
const RTL_LETTER = /[\p{Script=Arabic}\p{Script=Hebrew}\p{Script=Syriac}\p{Script=Thaana}]/u;
const DIRECTION_MARK = /^[\u061C\u200E\u200F\u2066-\u2069]$/u;
const FRENCH_SPACE = /^[\u00A0\u2009\u202F]$/u;

const CHARACTER_NAMES: Record<string, string> = {
  "U+00A0": "no-break space",
  "U+00AD": "soft hyphen",
  "U+034F": "combining grapheme joiner",
  "U+061C": "Arabic letter mark",
  "U+2009": "thin space",
  "U+200A": "hair space",
  "U+200B": "zero width space",
  "U+200C": "zero width non-joiner",
  "U+200D": "zero width joiner",
  "U+200E": "left-to-right mark",
  "U+200F": "right-to-left mark",
  "U+202F": "narrow no-break space",
  "U+2060": "word joiner",
  "U+3164": "Hangul filler",
  "U+FEFF": "byte order mark",
};

interface CharacterChange {
  codePoint: string;
  name: string;
  action: "removed" | "replaced_with_space";
  count: number;
}

interface StripResult {
  cleaned: string;
  changes: CharacterChange[];
  preserved: number;
}

function describeCodePoint(character: string): { codePoint: string; name: string } {
  const value = character.codePointAt(0) ?? 0;
  const codePoint = `U+${value.toString(16).toUpperCase().padStart(4, "0")}`;
  let name = CHARACTER_NAMES[codePoint];
  if (name === undefined) {
    if (value >= 0xe0000 && value <= 0xe007f) name = "tag character";
    else if ((value >= 0xfe00 && value <= 0xfe0f) || (value >= 0xe0100 && value <= 0xe01ef)) name = "variation selector";
    else if ((value >= 0x202a && value <= 0x202e) || (value >= 0x2066 && value <= 0x2069)) name = "text direction control";
    else if (value >= 0x2000 && value <= 0x205f) name = "typographic space";
    else name = "invisible format character";
  }
  return { codePoint, name };
}

function stripInvisible(text: string, keepFrenchSpaces: boolean): StripResult {
  const isRtl = RTL_LETTER.test(text);
  const changes = new Map<string, CharacterChange>();
  let preserved = 0;

  const record = (character: string, action: CharacterChange["action"]): void => {
    const existing = changes.get(character);
    if (existing) existing.count += 1;
    else changes.set(character, { ...describeCodePoint(character), action, count: 1 });
  };

  const cleaned = text.replace(UNICODE_SCAN, (match: string, keep?: string, strip?: string) => {
    if (keep !== undefined) {
      for (const character of keep) {
        if (IS_INVISIBLE.test(character)) preserved += 1;
      }
      return keep;
    }
    if (strip !== undefined) {
      if (isRtl && DIRECTION_MARK.test(strip)) {
        preserved += 1;
        return strip;
      }
      record(strip, "removed");
      return "";
    }
    if (keepFrenchSpaces && FRENCH_SPACE.test(match)) {
      preserved += 1;
      return match;
    }
    record(match, "replaced_with_space");
    return " ";
  });

  return { cleaned, changes: [...changes.values()], preserved };
}

function stripWatermarks(args: JsonObject): JsonObject {
  const text = readText(args, "text");
  const locale = readLocale(args) ?? "en";
  const { cleaned, changes, preserved } = stripInvisible(text, baseLanguage(locale) === "fr");
  return {
    cleaned,
    changed: cleaned !== text,
    changes,
    preservedCharacters: preserved,
    note: "Covers invisible and non-standard space characters only. It does not affect watermarks carried by word choice.",
  };
}

// ---------------------------------------------------------------------------
// Rhythm and phrasing
// ---------------------------------------------------------------------------

const MATTR_WINDOW = 50;
const MIN_SENTENCES = 5;
const MIN_WORDS = 50;

const CLICHES: ReadonlyArray<readonly [label: string, pattern: RegExp]> = [
  ["delve into", /\bdelv(?:e|es|ed|ing)\b/gi],
  ["tapestry", /\btapestry\b/gi],
  ["testament to", /\btestament to\b/gi],
  ["in today's … world", /\bin today's (?:[\w-]+ ){0,3}(?:world|landscape|age|era)\b/gi],
  ["ever-evolving", /\bever-(?:evolving|changing)\b/gi],
  ["it's important to note", /\bit(?:'s| is) (?:important|worth|crucial) (?:to note|noting|to remember)\b/gi],
  ["plays a crucial role", /\bplay(?:s|ed|ing)? an? (?:crucial|vital|pivotal|key|significant) role\b/gi],
  ["navigate the complexities", /\bnavigat(?:e|es|ing) the (?:complexities|landscape|challenges)\b/gi],
  ["unlock the potential", /\bunlock(?:s|ing)? (?:the|your|their|its) (?:full )?(?:potential|power)\b/gi],
  ["harness the power", /\bharness(?:es|ing)? the power\b/gi],
  ["game-changer", /\bgame[- ]chang(?:er|ers|ing)\b/gi],
  ["cutting-edge", /\bcutting-edge\b/gi],
  ["seamless", /\bseamless(?:ly)?\b/gi],
  ["embark on", /\bembark(?:s|ed|ing)? on\b/gi],
  ["in the realm of", /\bin the realm of\b/gi],
  ["at the end of the day", /\bat the end of the day\b/gi],
  ["in conclusion", /\bin conclusion\b/gi],
  ["furthermore / moreover", /\b(?:furthermore|moreover)\b/gi],
  ["not only … but also", /\bnot only\b[^.!?]{1,120}\bbut also\b/gi],
  ["not just X, it's Y", /\b(?:isn't|is not|not) just\b[^.!?]{1,80}[,;—–-]\s*(?:it's|it is|but)\b/gi],
];

const ABBREVIATION_END = /(?:^|[\s(])(?:Mr|Mrs|Ms|Dr|Prof|St|vs|Fig|No|al|e\.g|i\.e|cf|approx)\.\s*$/;

function splitSentences(text: string, locale: string): string[] {
  const sentences: string[] = [];
  let pending = "";
  for (const { segment } of new Intl.Segmenter(locale, { granularity: "sentence" }).segment(text)) {
    pending += segment;
    if (ABBREVIATION_END.test(pending)) continue;
    if (pending.trim() !== "") sentences.push(pending.trim());
    pending = "";
  }
  if (pending.trim() !== "") sentences.push(pending.trim());
  return sentences;
}

function burstinessCv(lengths: readonly number[]): number | null {
  if (lengths.length < 2) return null;
  const mean = lengths.reduce((sum, length) => sum + length, 0) / lengths.length;
  if (mean === 0) return null;
  const variance = lengths.reduce((sum, length) => sum + (length - mean) ** 2, 0) / lengths.length;
  return Math.sqrt(variance) / mean;
}

/** Average share of distinct words across every window of MATTR_WINDOW words. */
function movingTtr(words: readonly string[]): number | null {
  if (words.length === 0) return null;
  const size = Math.min(MATTR_WINDOW, words.length);
  const counts = new Map<string, number>();
  let total = 0;
  let windows = 0;
  words.forEach((word, index) => {
    counts.set(word, (counts.get(word) ?? 0) + 1);
    const leaving = index >= size ? words[index - size] : undefined;
    if (leaving !== undefined) {
      const left = (counts.get(leaving) ?? 1) - 1;
      if (left === 0) counts.delete(leaving);
      else counts.set(leaving, left);
    }
    if (index >= size - 1) {
      total += counts.size / size;
      windows += 1;
    }
  });
  return total / windows;
}

/** For each sentence, how many consecutive sentences share nearly the same length. */
function evenRunLengths(lengths: readonly number[]): number[] {
  const runs = new Array<number>(lengths.length).fill(1);
  let start = 0;
  for (let index = 1; index <= lengths.length; index += 1) {
    const current = lengths[index];
    const previous = lengths[index - 1];
    const continues =
      current !== undefined && previous !== undefined && current >= 8 && previous >= 8 && Math.abs(current - previous) <= 2;
    if (!continues) {
      runs.fill(index - start, start, index);
      start = index;
    }
  }
  return runs;
}

function round(value: number | null): number | null {
  return value === null ? null : Math.round(value * 1000) / 1000;
}

function scanAiRisk(args: JsonObject): JsonObject {
  const text = stripInvisible(readText(args, "text"), true).cleaned;
  const locale = readLocale(args) ?? "en";
  const isEnglish = baseLanguage(locale) === "en";

  const wordSegmenter = new Intl.Segmenter(locale, { granularity: "word" });
  const sentences = splitSentences(text, locale)
    .map((sentence) => ({
      text: sentence,
      words: [...wordSegmenter.segment(sentence)]
        .filter((part) => part.isWordLike === true)
        .map((part) => part.segment.toLocaleLowerCase(locale)),
    }))
    .filter((sentence) => sentence.words.length > 0);

  const words = sentences.flatMap((sentence) => sentence.words);
  const lengths = sentences.map((sentence) => sentence.words.length);
  const runs = evenRunLengths(lengths);
  const clicheCounts = new Map<string, number>();

  const flagged: Array<{ index: number; text: string; words: number; reasons: string[] }> = [];
  sentences.forEach((sentence, index) => {
    const reasons: string[] = [];

    if (isEnglish) {
      const comparable = sentence.text.replace(/[\u2018\u2019]/g, "'");
      for (const [label, pattern] of CLICHES) {
        const hits = comparable.match(pattern)?.length ?? 0;
        if (hits === 0) continue;
        clicheCounts.set(label, (clicheCounts.get(label) ?? 0) + hits);
        reasons.push(`Uses a stock phrase: "${label}".`);
      }
    }

    const run = runs[index] ?? 1;
    if (run >= 3) {
      reasons.push(`One of ${run} sentences in a row with nearly the same length (${sentence.words.length} words here).`);
    }

    const opener = sentence.words[0];
    if (opener !== undefined && opener === sentences[index - 1]?.words[0] && opener === sentences[index - 2]?.words[0]) {
      reasons.push(`At least the third sentence in a row to open with "${opener}".`);
    }

    if (reasons.length > 0) {
      flagged.push({ index: index + 1, text: sentence.text, words: sentence.words.length, reasons });
    }
  });

  const cv = burstinessCv(lengths);
  const mattr = movingTtr(words);
  const clicheTotal = [...clicheCounts.values()].reduce((sum, count) => sum + count, 0);

  let risk: "insufficient_text" | "low" | "moderate" | "high" = "insufficient_text";
  if (sentences.length >= MIN_SENTENCES && words.length >= MIN_WORDS) {
    let points = 0;
    if (cv !== null) points += cv < 0.3 ? 2 : cv < 0.45 ? 1 : 0;
    if (clicheTotal > 0) points += (clicheTotal / words.length) * 100 >= 2 ? 2 : 1;
    if (mattr !== null && mattr < 0.65) points += 1;
    if (flagged.length / sentences.length >= 0.5) points += 1;
    risk = points >= 4 ? "high" : points >= 2 ? "moderate" : "low";
  }

  const notes = [
    "This is a writing heuristic with hand-set thresholds. It does not predict any detector's score and cannot show who wrote a text.",
  ];
  if (risk === "insufficient_text") {
    notes.push(`A risk level needs at least ${MIN_SENTENCES} sentences and ${MIN_WORDS} words.`);
  }
  if (!isEnglish) notes.push("Stock phrases are checked in English only.");

  return {
    risk,
    metrics: {
      words: words.length,
      sentences: sentences.length,
      burstinessCv: round(cv),
      movingTtr: round(mattr),
      movingTtrWindow: Math.min(MATTR_WINDOW, words.length),
      clicheHits: clicheTotal,
    },
    cliches: [...clicheCounts].map(([phrase, count]) => ({ phrase, count })),
    flaggedSentenceCount: flagged.length,
    flaggedSentences: flagged.slice(0, MAX_REPORTED_SENTENCES),
    notes,
  };
}

// ---------------------------------------------------------------------------
// Fact comparison
// ---------------------------------------------------------------------------

const FACT_KINDS = ["numbers", "percentages", "currencies", "dates", "quotes", "citations"] as const;
type FactKind = (typeof FACT_KINDS)[number];

/** Per kind: normalized value -> the value as first written. */
type Facts = Record<FactKind, Map<string, string>>;

const CURRENCY_CODES: Record<string, string> = {
  $: "USD", US$: "USD", DOLLAR: "USD", DOLLARS: "USD",
  CA$: "CAD", A$: "AUD", AU$: "AUD",
  "€": "EUR", EURO: "EUR", EUROS: "EUR",
  "£": "GBP",
  "¥": "JPY", YEN: "JPY",
  "₹": "INR", RUPEE: "INR", RUPEES: "INR",
};

const MAGNITUDES: Record<string, string> = {
  k: "thousand", m: "million", mn: "million", b: "billion", bn: "billion",
};

const SIGN = String.raw`((?<![\p{L}\p{N}])[-\u2212])?`;
const ISO_CURRENCY = "USD|EUR|GBP|JPY|CAD|AUD|CHF|INR";

function decimalSeparator(locale: string): "." | "," {
  const part = new Intl.NumberFormat(locale).formatToParts(1.5).find(({ type }) => type === "decimal");
  return part?.value === "," ? "," : ".";
}

function numberPattern(decimal: "." | ","): string {
  // A plain space groups digits only in locales that write 1 234,5.
  const spaces = String.raw`\u00A0\u2009\u202F` + (decimal === "," ? " " : "");
  return String.raw`(\d{1,3}(?:[${spaces}]\d{3})+(?!\d)(?:[.,]\d+)?|\d+(?:[.,]\d+)*)`;
}

function normalizeNumber(raw: string, decimal: "." | ","): string {
  const compact = raw.replace(/\s/g, "");
  if (decimal === "," && /^\d{1,3}(?:\.\d{3})+(?:,\d+)?$/.test(compact)) {
    return compact.replace(/\./g, "").replace(",", ".");
  }
  if (decimal === "." && /^\d{1,3}(?:,\d{3})+(?:\.\d+)?$/.test(compact)) {
    return compact.replace(/,/g, "");
  }
  return /^\d+,\d+$/.test(compact) ? compact.replace(",", ".") : compact;
}

/** Month names in English and in the given locale, mapped to 1-12. */
function monthNames(locale: string): Map<string, number> {
  const names = new Map<string, number>([["Sept", 9]]);
  for (const language of ["en", locale]) {
    for (const width of ["long", "short"] as const) {
      const formatter = new Intl.DateTimeFormat(language, { day: "numeric", month: width, timeZone: "UTC" });
      for (let month = 0; month < 12; month += 1) {
        const part = formatter.formatToParts(new Date(Date.UTC(2024, month, 5))).find(({ type }) => type === "month");
        const name = part?.value.replace(/\.$/, "") ?? "";
        if (!/^\p{L}{3,}$/u.test(name)) continue;
        names.set(name, month + 1);
        names.set(name.charAt(0).toLocaleUpperCase(language) + name.slice(1), month + 1);
      }
    }
  }
  return names;
}

function dateKey(year: string | undefined, month: number | undefined, day: string | undefined): string {
  const pad = (value: string): string => value.padStart(2, "0");
  return [year ?? "????", month === undefined ? "??" : pad(String(month)), day === undefined ? "??" : pad(day)].join("-");
}

function extractFacts(text: string, locale: string): Facts {
  // Hidden characters inside a number must not register as a changed fact.
  const source = stripInvisible(text, true).cleaned;
  const facts: Facts = {
    numbers: new Map(),
    percentages: new Map(),
    currencies: new Map(),
    dates: new Map(),
    quotes: new Map(),
    citations: new Map(),
  };
  const add = (kind: FactKind, key: string, shown: string): void => {
    if (!facts[kind].has(key)) facts[kind].set(key, shown.trim());
  };

  // Quotes overlap other facts, so they are read from the unmasked text.
  for (const match of source.matchAll(/„([^“”\n]+)[“”]|“([^”]+)”|«([^»]+)»|"([^"\n]+)"/gu)) {
    const inner = match[1] ?? match[2] ?? match[3] ?? match[4] ?? "";
    const key = inner.replace(/[\u2018\u2019]/g, "'").replace(/\s+/g, " ").trim().replace(/[.,]$/, "");
    if (key !== "") add("quotes", key, match[0]);
  }

  // Everything else is masked once claimed, so 2024 in a date is not also a number.
  let remaining = source;
  const take = (kind: FactKind, pattern: RegExp, toKey: (match: string, groups: Array<string | undefined>) => string): void => {
    remaining = remaining.replace(pattern, (match: string, ...groups: Array<string | undefined>) => {
      add(kind, toKey(match, groups), match);
      return "\u0001".repeat(match.length);
    });
  };

  const trimEnd = (value: string): string => value.replace(/[.,;:!?]+$/, "");
  take("citations", /https?:\/\/[^\s<>"“”«»)\]]+/gu, trimEnd);
  take("citations", /\barXiv:\s?\d{4}\.\d{4,5}(?:v\d+)?/giu, (match) => match.toLowerCase().replace(/\s/g, ""));
  take("citations", /\b10\.\d{4,9}\/[^\s<>"“”«»)\]]+/gu, (match) => trimEnd(match).toLowerCase());

  const months = monthNames(locale);
  const monthPattern = `(${[...months.keys()].sort((a, b) => b.length - a.length).join("|")})(?!\\p{L})\\.?`;
  take("dates", /(?<!\d)(\d{4})-(\d{2})-(\d{2})(?!\d)/gu, (_match, [year, month, day]) => dateKey(year, Number(month), day));
  take(
    "dates",
    new RegExp(String.raw`(?<!\d)(\d{1,2})(?:st|nd|rd|th|er|\.)?\s+(?:of\s+|de\s+)?${monthPattern}(?:,?\s+(?:de\s+)?(\d{4})(?!\d))?`, "gu"),
    (_match, [day, month, year]) => dateKey(year, months.get(month ?? ""), day),
  );
  take(
    "dates",
    new RegExp(String.raw`(?<!\p{L})${monthPattern}\s+(\d{1,2})(?:st|nd|rd|th)?(?!\d)(?:,?\s+(\d{4})(?!\d))?`, "gu"),
    (_match, [month, day, year]) => dateKey(year, months.get(month ?? ""), day),
  );
  take(
    "dates",
    new RegExp(String.raw`(?<!\p{L})${monthPattern}\s+(?:de\s+)?(\d{4})(?!\d)`, "gu"),
    (_match, [month, year]) => dateKey(year, months.get(month ?? ""), undefined),
  );
  // 03/04/2024 is ambiguous, so numeric dates are compared as written.
  take("dates", /(?<!\d)\d{1,2}([/.])\d{1,2}\1(?:\d{4}|\d{2})(?!\d)/gu, (match) => match);

  const authorYear = (match: string): string =>
    match.replace(/[(),.]/g, " ").replace(/&/g, "and").replace(/\s+/g, " ").trim().toLowerCase();
  take("citations", /\((?:(?:see|cf\.|e\.g\.,?)\s+)?\p{Lu}[^()\d]{0,120}(?:19|20)\d{2}[a-z]?(?:[,;:][^()]{0,200})?\)/gu, authorYear);
  take(
    "citations",
    /\p{Lu}[\p{L}'’-]+(?:\s+(?:et al\.?|(?:and|&)\s+\p{Lu}[\p{L}'’-]+))?\s+\((?:19|20)\d{2}[a-z]?\)/gu,
    authorYear,
  );
  take("citations", /\[\d+(?:\s*[,;\u2013-]\s*\d+)*\]/gu, (match) => match.replace(/\s/g, "").replace(/\u2013/g, "-"));

  const decimal = decimalSeparator(locale);
  const number = numberPattern(decimal);
  const signed = (sign: string | undefined, raw: string | undefined): string =>
    `${sign === undefined ? "" : "-"}${normalizeNumber(raw ?? "", decimal)}`;

  const moneyMagnitude = String.raw`(?:\s?(thousand|million|billion|trillion|mn|bn|k|m|b)(?![\p{L}\p{N}]))?`;
  const moneyKey = (
    sign: string | undefined,
    raw: string | undefined,
    magnitude: string | undefined,
    currency: string | undefined,
  ): string => {
    const unit = (currency ?? "").toUpperCase();
    const scale = magnitude?.toLowerCase();
    return [signed(sign, raw), scale === undefined ? "" : (MAGNITUDES[scale] ?? scale), CURRENCY_CODES[unit] ?? unit]
      .filter((part) => part !== "")
      .join(" ");
  };
  take(
    "currencies",
    new RegExp(
      String.raw`${SIGN}(US\$|CA\$|AU\$|A\$|[$€£¥₹]|(?<!\p{L})(?:${ISO_CURRENCY}))\s?${number}${moneyMagnitude}`,
      "giu",
    ),
    (_match, [sign, currency, raw, magnitude]) => moneyKey(sign, raw, magnitude, currency),
  );
  take(
    "currencies",
    new RegExp(
      String.raw`${SIGN}${number}${moneyMagnitude}\s?([$€£¥₹]|(?:${ISO_CURRENCY}|dollars?|euros?|yen|rupees?)(?!\p{L}))`,
      "giu",
    ),
    (_match, [sign, raw, magnitude, currency]) => moneyKey(sign, raw, magnitude, currency),
  );

  take(
    "percentages",
    new RegExp(String.raw`${SIGN}${number}\s?(%|percentage points?|per ?cent|pour cent|por ciento|prozent|pp)(?!\p{L})`, "giu"),
    (_match, [sign, raw, unit]) => `${signed(sign, raw)}${/^(?:percentage|pp)/i.test(unit ?? "") ? " points" : "%"}`,
  );
  take(
    "numbers",
    new RegExp(String.raw`${SIGN}${number}(?:\s?(thousand|million|billion|trillion|k)(?![\p{L}\p{N}]))?`, "giu"),
    (_match, [sign, raw, magnitude]) => {
      const scale = magnitude?.toLowerCase();
      return signed(sign, raw) + (scale === undefined ? "" : ` ${MAGNITUDES[scale] ?? scale}`);
    },
  );

  return facts;
}

function verifyFactLock(args: JsonObject): JsonObject {
  const original = readText(args, "original");
  const rewritten = readText(args, "rewritten");
  const locale = readLocale(args) ?? "en";
  const before = extractFacts(original, locale);
  const after = extractFacts(rewritten, locale);

  let missingTotal = 0;
  let addedTotal = 0;
  const categories: JsonObject = {};
  for (const kind of FACT_KINDS) {
    const missing = [...before[kind]].filter(([key]) => !after[kind].has(key)).map(([, shown]) => shown);
    const added = [...after[kind]].filter(([key]) => !before[kind].has(key)).map(([, shown]) => shown);
    missingTotal += missing.length;
    addedTotal += added.length;
    categories[kind] = { checked: before[kind].size, missing, added };
  }

  return {
    passed: missingTotal === 0 && addedTotal === 0,
    missingCount: missingTotal,
    addedCount: addedTotal,
    categories,
    note: "Compares distinct values, not meaning. It does not catch two figures swapped between subjects, dropped repeats, names, or numbers written as words.",
  };
}

// ---------------------------------------------------------------------------
// Online rewriting (only with GHOSTIZE_API_KEY)
// ---------------------------------------------------------------------------

/** Sends `{ text, locale? }` and returns the API's JSON response unchanged. */
async function humanizeText(args: JsonObject): Promise<unknown> {
  const text = readText(args, "text");
  const locale = readLocale(args);

  let status: number;
  let body: string;
  try {
    const response = await fetch(API_URL, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${API_KEY}`,
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify(locale === undefined ? { text } : { text, locale }),
      // A redirect must never carry the text or key to another address.
      redirect: "error",
      signal: AbortSignal.timeout(API_TIMEOUT_MS),
    });
    status = response.status;
    body = await response.text();
  } catch (error) {
    if (error instanceof Error && error.name === "TimeoutError") {
      throw new ToolError(`The Ghostize API did not answer within ${API_TIMEOUT_MS / 1000} seconds.`);
    }
    throw new ToolError("Could not reach the Ghostize API. Check the network connection and try again.");
  }

  if (status === 401 || status === 403) {
    throw new ToolError(`The Ghostize API rejected the key (HTTP ${status}). Check GHOSTIZE_API_KEY.`);
  }
  if (status === 429) {
    throw new ToolError("The Ghostize API rate or usage limit was reached (HTTP 429). Try again later.");
  }
  if (status < 200 || status > 299) {
    throw new ToolError(`The Ghostize API returned HTTP ${status}: ${body.slice(0, 500)}`);
  }
  try {
    return JSON.parse(body) as unknown;
  } catch {
    throw new ToolError("The Ghostize API returned a response that is not valid JSON.");
  }
}

// ---------------------------------------------------------------------------
// Tool registry
// ---------------------------------------------------------------------------

interface Tool {
  definition: JsonObject & { name: string };
  run: (args: JsonObject) => unknown;
}

const LOCALE_PROPERTY = {
  type: "string",
  description: 'Language tag of the text, such as "en" or "fr". Defaults to "en".',
};
const OFFLINE_ANNOTATIONS = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
};

const tools: Tool[] = [
  {
    definition: {
      name: "scan_ai_risk",
      title: "Scan writing rhythm and phrasing",
      description:
        "Runs offline. Measures sentence-length variation (burstiness CV), vocabulary variety (moving TTR) and English stock phrases, and gives reasons for each flagged sentence. A heuristic for editing, not an AI detector or evidence of authorship.",
      inputSchema: {
        type: "object",
        properties: {
          text: { type: "string", description: "Text to scan." },
          locale: LOCALE_PROPERTY,
        },
        required: ["text"],
        additionalProperties: false,
      },
      annotations: OFFLINE_ANNOTATIONS,
    },
    run: scanAiRisk,
  },
  {
    definition: {
      name: "verify_fact_lock",
      title: "Compare facts between two drafts",
      description:
        "Runs offline. Lists numbers, percentages, currency amounts, dates, quotes and citations that are missing from, or new in, a rewritten text. Compares values only and does not check whether a claim is true.",
      inputSchema: {
        type: "object",
        properties: {
          original: { type: "string", description: "Text before editing." },
          rewritten: { type: "string", description: "Text after editing." },
          locale: LOCALE_PROPERTY,
        },
        required: ["original", "rewritten"],
        additionalProperties: false,
      },
      annotations: OFFLINE_ANNOTATIONS,
    },
    run: verifyFactLock,
  },
  {
    definition: {
      name: "strip_watermarks",
      title: "Remove invisible characters",
      description:
        'Runs offline. Removes invisible Unicode characters and replaces non-standard spaces with normal ones. Keeps emoji sequences and joiners that scripts such as Persian and Hindi need, and keeps French no-break and narrow spaces when locale is "fr". Does not affect watermarks carried by word choice.',
      inputSchema: {
        type: "object",
        properties: {
          text: { type: "string", description: "Text to clean." },
          locale: LOCALE_PROPERTY,
        },
        required: ["text"],
        additionalProperties: false,
      },
      annotations: OFFLINE_ANNOTATIONS,
    },
    run: stripWatermarks,
  },
];

if (API_KEY !== "") {
  tools.push({
    definition: {
      name: "humanize_text",
      title: "Rewrite text with the Ghostize API (online)",
      description:
        `USES THE NETWORK. Sends the full text to ${API_URL} using the configured GHOSTIZE_API_KEY and returns the API response. May count against the account's usage. Do not send text the user has not agreed to share with this service. The result can be checked offline with verify_fact_lock.`,
      inputSchema: {
        type: "object",
        properties: {
          text: { type: "string", description: "Text to rewrite. It leaves this device." },
          locale: {
            type: "string",
            description: 'Language tag of the text, such as "en" or "fr". Omitted from the request when not given.',
          },
        },
        required: ["text"],
        additionalProperties: false,
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: true,
      },
    },
    run: humanizeText,
  });
}

// ---------------------------------------------------------------------------
// JSON-RPC
// ---------------------------------------------------------------------------

function initialize(params: JsonObject): JsonObject {
  const requested = params["protocolVersion"];
  return {
    protocolVersion: PROTOCOL_VERSIONS.find((version) => version === requested) ?? PROTOCOL_VERSIONS[0],
    capabilities: { tools: {} },
    serverInfo: { name: SERVER_NAME, version: SERVER_VERSION },
    instructions:
      "scan_ai_risk, verify_fact_lock and strip_watermarks run offline." +
      (API_KEY === "" ? "" : " humanize_text sends text to api.ghostize.com."),
  };
}

async function callTool(params: JsonObject): Promise<JsonObject> {
  const name = params["name"];
  if (typeof name !== "string") throw new RpcError(-32602, "Missing tool name.");
  const tool = tools.find(({ definition }) => definition.name === name);
  if (tool === undefined) {
    const hint = name === "humanize_text" ? " Set GHOSTIZE_API_KEY and restart the server to enable it." : "";
    throw new RpcError(-32602, `Unknown tool: ${name}.${hint}`);
  }
  const args = params["arguments"] ?? {};
  if (!isObject(args)) throw new RpcError(-32602, "Tool arguments must be an object.");

  try {
    const result = await tool.run(args);
    return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }], isError: false };
  } catch (error) {
    if (!(error instanceof ToolError)) throw error;
    return { content: [{ type: "text", text: error.message }], isError: true };
  }
}

async function dispatch(method: string, params: JsonObject): Promise<JsonObject> {
  switch (method) {
    case "initialize":
      return initialize(params);
    case "ping":
      return {};
    case "tools/list":
      return { tools: tools.map(({ definition }) => definition) };
    case "tools/call":
      return callTool(params);
    default:
      throw new RpcError(-32601, `Method not found: ${method}`);
  }
}

function errorResponse(id: RequestId | null, code: number, message: string): JsonObject {
  return { jsonrpc: "2.0", id, error: { code, message } };
}

async function handleMessage(message: unknown): Promise<JsonObject | undefined> {
  if (!isObject(message) || message["jsonrpc"] !== "2.0") {
    return errorResponse(null, -32600, "Invalid request.");
  }
  const method = message["method"];
  if (typeof method !== "string") {
    // This server sends no requests, so stray responses are ignored.
    return "result" in message || "error" in message ? undefined : errorResponse(null, -32600, "Invalid request.");
  }
  // Notifications, including notifications/initialized, never get a reply.
  if (!("id" in message)) return undefined;

  const id = message["id"];
  if (typeof id !== "string" && typeof id !== "number") {
    return errorResponse(null, -32600, "Request id must be a string or number.");
  }
  const params = message["params"] ?? {};
  if (!isObject(params)) return errorResponse(id, -32602, "Params must be an object.");

  try {
    return { jsonrpc: "2.0", id, result: await dispatch(method, params) };
  } catch (error) {
    if (error instanceof RpcError) return errorResponse(id, error.code, error.message);
    process.stderr.write(`${SERVER_NAME}: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}\n`);
    return errorResponse(id, -32603, "Internal error.");
  }
}

function send(message: JsonObject | JsonObject[]): void {
  // Some clients treat U+2028 and U+2029 as line breaks, so escape them.
  const line = JSON.stringify(message).replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");
  process.stdout.write(`${line}\n`);
}

async function handleLine(line: string): Promise<void> {
  if (line.trim() === "") return;
  let parsed: unknown;
  try {
    parsed = JSON.parse(line);
  } catch {
    send(errorResponse(null, -32700, "Parse error."));
    return;
  }

  // Protocol version 2025-03-26 allows batches.
  if (Array.isArray(parsed) && parsed.length > 0) {
    const responses = (await Promise.all(parsed.map(handleMessage))).filter(
      (response): response is JsonObject => response !== undefined,
    );
    if (responses.length > 0) send(responses);
    return;
  }
  const response = await handleMessage(parsed);
  if (response !== undefined) send(response);
}

// node:readline also splits on U+2028 and U+2029, which are legal inside JSON
// strings and likely in this server's input. Split on "\n" only.
let buffer = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk: string) => {
  const lines = (buffer + chunk).split("\n");
  buffer = lines.pop() ?? "";
  for (const line of lines) void handleLine(line);
});
process.stdin.on("end", () => {
  if (buffer !== "") void handleLine(buffer);
});

// The client closed the pipe.
process.stdout.on("error", () => process.exit(0));
