/**
 * Text Cleaner for Google Docs
 * https://ghostize.com
 *
 * Removes invisible Unicode characters from the open document. Everything runs
 * inside Apps Script, and the document text is not sent anywhere else.
 *
 * Setup:
 *   1. In your document, open Extensions > Apps Script.
 *   2. Replace the editor contents with this file and save.
 *   3. Reload the document, then choose
 *      Text Cleaner > Remove invisible characters.
 *
 * Formatting is kept. So are emoji sequences, joiners needed by scripts such as
 * Persian and Hindi, and direction marks in right-to-left text. No-break and
 * narrow spaces are left alone because French and other languages use them.
 *
 * @OnlyCurrentDoc
 */

var EMOJI_UNIT = '\\p{Extended_Pictographic}(?:\\p{Emoji_Modifier}|[\\uFE0E\\uFE0F])?';

var JOINING_SCRIPTS = [
  'Arabic', 'Syriac', 'Mongolian', 'Devanagari', 'Bengali', 'Gurmukhi', 'Gujarati', 'Oriya',
  'Tamil', 'Telugu', 'Kannada', 'Malayalam', 'Sinhala', 'Khmer', 'Myanmar'
].map(function (script) {
  return '\\p{Script=' + script + '}';
}).join('');

// Sequences in which an invisible character changes what the reader sees.
var KEEP = [
  '\\u{1F3F4}[\\u{E0030}-\\u{E0039}\\u{E0061}-\\u{E007A}]{1,7}\\u{E007F}',
  '[0-9#*]\\uFE0F\\u20E3',
  EMOJI_UNIT + '(?:\\u200D' + EMOJI_UNIT + ')*',
  '(?<=[' + JOINING_SCRIPTS + '])[\\u200C\\u200D]',
  '\\p{Script=Han}[\\uFE00-\\uFE02\\u{E0100}-\\u{E01EF}]',
  '\\p{Script=Mongolian}[\\u180B-\\u180F]'
].join('|');

var STRIP = '[\\u00AD\\u034F\\u061C\\u180B-\\u180F\\u200B-\\u200F\\u202A-\\u202E\\u2060-\\u206F' +
  '\\u3164\\uFE00-\\uFE0F\\uFEFF\\uFFA0\\uFFF9-\\uFFFB\\u{1D173}-\\u{1D17A}\\u{E0000}-\\u{E0FFF}]';

var RTL_LETTER = /[\p{Script=Arabic}\p{Script=Hebrew}\p{Script=Syriac}\p{Script=Thaana}]/u;
var DIRECTION_MARK = /^[\u061C\u200E\u200F\u2066-\u2069]$/;

function onOpen() {
  DocumentApp.getUi()
    .createMenu('Text Cleaner')
    .addItem('Remove invisible characters', 'removeInvisibleCharacters')
    .addToUi();
}

function removeInvisibleCharacters() {
  var ui = DocumentApp.getUi();
  var removed = 0;
  DocumentApp.getActiveDocument().getTabs().forEach(function (tab) {
    removed += cleanTab_(tab);
  });

  var message = 'No invisible characters found.';
  if (removed === 1) message = 'Removed 1 invisible character.';
  if (removed > 1) message = 'Removed ' + removed + ' invisible characters.';
  ui.alert('Text Cleaner', message, ui.ButtonSet.OK);
}

function cleanTab_(tab) {
  var removed = 0;
  if (tab.getType() === DocumentApp.TabType.DOCUMENT_TAB) {
    var content = tab.asDocumentTab();
    removed += cleanElement_(content.getBody());
    removed += cleanElement_(content.getHeader());
    removed += cleanElement_(content.getFooter());
    content.getFootnotes().forEach(function (footnote) {
      removed += cleanElement_(footnote.getFootnoteContents());
    });
  }
  tab.getChildTabs().forEach(function (child) {
    removed += cleanTab_(child);
  });
  return removed;
}

function cleanElement_(element) {
  if (!element) return 0;
  if (element.getType() === DocumentApp.ElementType.TEXT) {
    return cleanText_(element.asText());
  }
  if (typeof element.getNumChildren !== 'function') return 0;

  var removed = 0;
  for (var i = element.getNumChildren() - 1; i >= 0; i--) {
    removed += cleanElement_(element.getChild(i));
  }
  return removed;
}

function cleanText_(textElement) {
  var value = textElement.getText();
  var isRtl = RTL_LETTER.test(value);
  var scan = new RegExp('(' + KEEP + ')|(' + STRIP + ')', 'gu');
  var ranges = [];
  var removed = 0;
  var match;

  while ((match = scan.exec(value)) !== null) {
    var character = match[2];
    if (character === undefined) continue;
    if (isRtl && DIRECTION_MARK.test(character)) continue;

    var start = match.index;
    var end = start + character.length - 1;
    var last = ranges[ranges.length - 1];
    if (last && last.end + 1 === start) {
      last.end = end;
    } else {
      ranges.push({ start: start, end: end });
    }
    removed++;
  }

  // Delete from the end so earlier positions stay valid. Deleting ranges,
  // rather than resetting the text, keeps the formatting.
  for (var i = ranges.length - 1; i >= 0; i--) {
    textElement.deleteText(ranges[i].start, ranges[i].end);
  }
  return removed;
}
