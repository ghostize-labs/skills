"use strict";

// All analysis happens in this popup. Nothing is stored or sent, and page text
// is only ever written to the DOM through `value` and `textContent`.

const MAX_BARS = 40;
const MIN_SENTENCES = 3;

const EMOJI_UNIT = String.raw`\p{Extended_Pictographic}(?:\p{Emoji_Modifier}|[\uFE0E\uFE0F])?`;

const JOINING_SCRIPTS = [
  "Arabic", "Syriac", "Mongolian", "Devanagari", "Bengali", "Gurmukhi", "Gujarati", "Oriya",
  "Tamil", "Telugu", "Kannada", "Malayalam", "Sinhala", "Khmer", "Myanmar",
]
  .map((script) => String.raw`\p{Script=${script}}`)
  .join("");

// Sequences in which an invisible character changes what the reader sees.
const KEEP = [
  String.raw`\u{1F3F4}[\u{E0030}-\u{E0039}\u{E0061}-\u{E007A}]{1,7}\u{E007F}`,
  String.raw`[0-9#*]\uFE0F\u20E3`,
  String.raw`${EMOJI_UNIT}(?:\u200D${EMOJI_UNIT})*`,
  String.raw`(?<=[${JOINING_SCRIPTS}])[\u200C\u200D]`,
  String.raw`\p{Script=Han}[\uFE00-\uFE02\u{E0100}-\u{E01EF}]`,
  String.raw`\p{Script=Mongolian}[\u180B-\u180F]`,
].join("|");

const STRIP = String.raw`[\u00AD\u034F\u061C\u180B-\u180F\u200B-\u200F\u202A-\u202E\u2060-\u206F\u3164\uFE00-\uFE0F\uFEFF\uFFA0\uFFF9-\uFFFB\u{1D173}-\u{1D17A}\u{E0000}-\u{E0FFF}]`;

const UNICODE_SCAN = new RegExp(`(${KEEP})|(${STRIP})`, "gu");
const RTL_LETTER = /[\p{Script=Arabic}\p{Script=Hebrew}\p{Script=Syriac}\p{Script=Thaana}]/u;
const DIRECTION_MARK = /^[\u061C\u200E\u200F\u2066-\u2069]$/;
const UNUSUAL_SPACE = /[\u00A0\u2000-\u200A\u202F\u205F]/g;

const elements = {
  reading: document.getElementById("reading"),
  rhythm: document.getElementById("rhythm"),
  words: document.getElementById("word-count"),
  burstiness: document.getElementById("burstiness"),
  invisible: document.getElementById("invisible-count"),
  text: document.getElementById("text"),
  characters: document.getElementById("characters"),
  copy: document.getElementById("copy"),
};

let cleanedText = "";

/** Runs inside the page, so it cannot use anything defined outside it. */
function readSelection() {
  const active = document.activeElement;
  const isTextField =
    active instanceof HTMLTextAreaElement ||
    (active instanceof HTMLInputElement && ["text", "search"].includes(active.type));
  if (isTextField && active.selectionStart !== active.selectionEnd) {
    return active.value.slice(active.selectionStart, active.selectionEnd);
  }
  return window.getSelection()?.toString() ?? "";
}

function stripInvisible(text) {
  const isRtl = RTL_LETTER.test(text);
  const counts = new Map();
  const cleaned = text.replace(UNICODE_SCAN, (match, keep) => {
    if (keep !== undefined) return match;
    if (isRtl && DIRECTION_MARK.test(match)) return match;
    const codePoint = `U+${match.codePointAt(0).toString(16).toUpperCase().padStart(4, "0")}`;
    counts.set(codePoint, (counts.get(codePoint) ?? 0) + 1);
    return "";
  });
  return { cleaned, counts };
}

function sentenceLengths(text) {
  const sentences = new Intl.Segmenter(undefined, { granularity: "sentence" });
  const words = new Intl.Segmenter(undefined, { granularity: "word" });
  return Array.from(sentences.segment(text), ({ segment }) => {
    let count = 0;
    for (const part of words.segment(segment)) {
      if (part.isWordLike) count += 1;
    }
    return count;
  }).filter((count) => count > 0);
}

function burstinessCv(lengths) {
  if (lengths.length < MIN_SENTENCES) return null;
  const mean = lengths.reduce((sum, length) => sum + length, 0) / lengths.length;
  const variance = lengths.reduce((sum, length) => sum + (length - mean) ** 2, 0) / lengths.length;
  return Math.sqrt(variance) / mean;
}

function describeRhythm(lengths, cv) {
  if (lengths.length === 0) return "Select text on the page, or paste it below.";
  if (cv === null) return `Add at least ${MIN_SENTENCES} sentences to measure rhythm.`;
  if (cv < 0.3) return "Sentences are close to the same length.";
  if (cv < 0.5) return "Sentence length varies a little.";
  return "Sentence length varies a lot.";
}

function drawRhythm(lengths) {
  const shown = lengths.slice(0, MAX_BARS);
  const longest = Math.max(1, ...shown);
  elements.rhythm.replaceChildren(
    ...shown.map((length) => {
      const bar = document.createElement("span");
      bar.style.height = `${(length / longest) * 100}%`;
      return bar;
    }),
  );

  let label = "No sentences to show";
  if (shown.length > 0) {
    const scope = lengths.length > shown.length ? `first ${shown.length} of ${lengths.length}` : `${shown.length}`;
    label = `Words per sentence, ${scope} sentences: ${shown.join(", ")}`;
  }
  elements.rhythm.setAttribute("aria-label", label);
}

function describeCharacters(counts, spaceCount) {
  const parts = [];
  if (counts.size > 0) {
    parts.push(`Found ${Array.from(counts, ([codePoint, count]) => `${codePoint} × ${count}`).join(", ")}.`);
  }
  if (spaceCount > 0) {
    parts.push(
      `${spaceCount} non-standard ${spaceCount === 1 ? "space" : "spaces"} kept, because some languages need them.`,
    );
  }
  return parts.join(" ");
}

function render() {
  const text = elements.text.value;
  const { cleaned, counts } = stripInvisible(text);
  const lengths = sentenceLengths(cleaned);
  const cv = burstinessCv(lengths);
  const wordCount = lengths.reduce((sum, length) => sum + length, 0);
  const invisibleCount = Array.from(counts.values()).reduce((sum, count) => sum + count, 0);
  const spaceCount = cleaned.match(UNUSUAL_SPACE)?.length ?? 0;

  cleanedText = cleaned;
  elements.words.textContent = wordCount.toLocaleString();
  elements.burstiness.textContent = cv === null ? "–" : cv.toFixed(2);
  elements.invisible.textContent = invisibleCount.toLocaleString();
  elements.reading.textContent = describeRhythm(lengths, cv);
  elements.characters.textContent = describeCharacters(counts, spaceCount);
  elements.copy.textContent = "Copy cleaned text";
  elements.copy.disabled = cleaned.trim() === "";
  drawRhythm(lengths);
}

async function copyCleanedText() {
  try {
    await navigator.clipboard.writeText(cleanedText);
    elements.copy.textContent = "Copied";
  } catch {
    elements.copy.textContent = "Could not copy. Try again";
  }
}

async function loadSelection() {
  let selection = "";
  let isBlocked = false;
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    const results = await chrome.scripting.executeScript({
      target: { tabId: tab.id, allFrames: true },
      func: readSelection,
    });
    for (const { result } of results) {
      if (typeof result === "string" && result.length > selection.length) selection = result;
    }
  } catch {
    // Chrome blocks scripts on its own pages, the Web Store and some files.
    isBlocked = true;
  }

  // Keep anything the user pasted while the selection was loading.
  if (elements.text.value === "") elements.text.value = selection;
  render();
  if (isBlocked && elements.text.value === "") {
    elements.reading.textContent = "Chrome does not allow reading this page. Paste text below.";
  }
}

elements.text.addEventListener("input", render);
elements.copy.addEventListener("click", copyCleanedText);
loadSelection();
