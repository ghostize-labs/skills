/** scrub, fact-lock and rhythm. */
import { compareFacts } from '../../core/src/integrity/facts';
import { analyzeStylometry } from '../../core/src/lib/stylometry';
import { analyzeWatermarks } from '../../core/src/lib/tools';
import { getOperation } from '../../core/src/integrity/operations';
import { evaluate } from './evaluate';
import { replaceFile } from './io';
import { type Command, type Finding, editMode, plural, usageError } from './run';

/** Matches the MCP tool, which lists the first 100 characters and counts all of them. */
const MAX_LISTED = 100;

export const scrub: Command = {
  name: 'scrub',
  about: 'Find or clean hidden Unicode characters',
  usage: '  ghostize scrub [FILE|-] [--check | --write] [--no-preserve-french] [--json]',
  details: `MODES       default prints the cleaned text; --check only reports; --write edits FILE
KEPT        emoji sequences, joiners and direction marks that a script needs,
            and U+202F next to French punctuation (unless --no-preserve-french)
NOT CHECKED watermarks carried by word choice; who or what wrote the text

EXIT CODES
  0 clean, or cleaning finished   1 --check found characters to clean
  2 bad input                     3 internal error

EXAMPLE
  ghostize scrub --check paper.md --json`,
  options: { check: { type: 'boolean' }, write: { type: 'boolean' }, 'no-preserve-french': { type: 'boolean' } },
  acceptsFile: true,
  run: async (values, file, inputs) => {
    const mode = editMode(values, file);
    const text = await inputs.read(file, { keepBom: true, allowEmpty: true });
    const { cleanedText, countsByFamily, hits } = analyzeWatermarks(text, { preserveFrench: values['no-preserve-french'] !== true });
    const removable = hits.filter(({ action }) => action !== 'keep');
    const findings = removable.slice(0, MAX_LISTED).map(({ code, name, line, column, action }): Finding => ({
      code: 'CHAR_HIDDEN',
      severity: 'error',
      message: `${code} ${name} at line ${line}, column ${column}: ${action === 'remove' ? 'remove it' : 'replace it with a normal space'}.`,
      line,
      column,
    }));
    const kept = hits.length - removable.length;
    const verb = mode === 'check' ? 'to clean' : 'cleaned';
    const summary = `${plural(removable.length, 'hidden character')} ${verb}${kept > 0 ? `, ${kept} kept` : ''}`;
    if (mode === 'write' && cleanedText !== text) await replaceFile(file, cleanedText);
    const unlisted = removable.length - findings.length;
    return {
      exitCode: mode === 'check' && removable.length > 0 ? 1 : 0,
      summary,
      findings,
      result: {
        cleanedText,
        countsByFamily,
        hits: hits.slice(0, MAX_LISTED).map(({ code, name, family, line, column, action, reason }) => ({
          code, name, family, line, column, action, reason,
        })),
      },
      ...(mode === 'check'
        ? {
            text: `scrub: ${summary}\n${findings.map(({ message }) => `  ${message}\n`).join('')}${unlisted > 0 ? `  ... and ${unlisted} more\n` : ''}`,
            isReport: true,
          }
        : { text: mode === 'write' ? '' : cleanedText, isReport: false, notes: [`scrub: ${summary}`] }),
    };
  },
};

const quoted = (value: string): string => (/^["“«]/u.test(value) ? value : `"${value}"`);
const capitalized = (value: string): string => value.charAt(0).toUpperCase() + value.slice(1);

export const factLock: Command = {
  name: 'fact-lock',
  about: 'Compare facts in two versions of a text',
  usage: '  ghostize fact-lock --original FILE|- --rewritten FILE|- [--json]',
  details: `CHECKS      numbers, units, currency, dates, citations, quotations
NOT CHECKED whether a claim is true; meaning; style

EXIT CODES
  0 all facts preserved   1 facts dropped, altered or added
  2 bad input             3 internal error

EXAMPLE
  git show HEAD:paper.md | ghostize fact-lock --original - --rewritten paper.md --json`,
  options: { original: { type: 'string' }, rewritten: { type: 'string' } },
  acceptsFile: false,
  run: async ({ original, rewritten }, _file, inputs) => {
    if (typeof original !== 'string' || typeof rewritten !== 'string') {
      throw usageError('--original and --rewritten are both required.', 'Run: ghostize fact-lock --help');
    }
    const report = compareFacts(await inputs.read(original), await inputs.read(rewritten));
    const { altered, dropped, added } = report;
    const findings: readonly Finding[] = [
      ...altered.map(({ type, before, after }): Finding => ({
        code: 'FACT_ALTERED', severity: 'error', message: `${capitalized(type)} changed from ${quoted(before)} to ${quoted(after)}.`, before, after,
      })),
      ...dropped.map((before): Finding => ({
        code: 'FACT_DROPPED', severity: 'error', message: `Missing from the rewrite: ${quoted(before)}.`, before,
      })),
      ...added.map((after): Finding => ({
        code: 'FACT_ADDED', severity: 'error', message: `Not in the original: ${quoted(after)}.`, after,
      })),
    ];
    const summary = `${altered.length} altered, ${dropped.length} dropped, ${added.length} added`;
    return {
      exitCode: report.passed ? 0 : 1,
      summary,
      findings,
      result: { ...report },
      text: `fact-lock: ${summary}, ${report.keptCount} kept\n${findings.map(({ message }) => `  ${message}\n`).join('')}`,
      isReport: true,
    };
  },
};

export const rhythm: Command = {
  name: 'rhythm',
  about: 'Measure sentence length, variation and stock phrases in English prose',
  usage: '  ghostize rhythm [FILE|-] [--json]',
  details: `MEASURES    sentence count and length, length variation, vocabulary range, stock phrases
NOT CHECKED who or what wrote the text; this is an editing aid, not an AI detector

EXIT CODES
  0 always, because rhythm is not a pass or fail property
  2 bad input   3 internal error

EXAMPLE
  ghostize rhythm draft.md`,
  options: {},
  acceptsFile: true,
  run: async (_values, file, inputs) => {
    const text = await inputs.read(file);
    const result = evaluate('analyze_writing_rhythm', { text }, [text], () => {
      const { sentenceCount, avgSentenceWords, burstinessCv, lexicalDiversity, clicheHits } = analyzeStylometry(text);
      // The note lives in the operation, so take it from there instead of keeping a second copy.
      const methodologyNote = String(getOperation('analyze_writing_rhythm')?.run({ text: '.' })['methodologyNote']);
      return { sentenceCount, avgSentenceWords, burstinessCv, lexicalDiversity, clicheHits, methodologyNote };
    });
    const { sentenceCount, avgSentenceWords, burstinessCv, lexicalDiversity, clicheHits, methodologyNote } = result;
    const summary = `${plural(sentenceCount, 'sentence')}, ${avgSentenceWords} words on average, variation ${burstinessCv}`;
    return {
      exitCode: 0,
      summary,
      findings: [],
      result,
      text: [
        `sentences           ${sentenceCount}`,
        `words per sentence  ${avgSentenceWords}`,
        `length variation    ${burstinessCv}`,
        `lexical diversity   ${lexicalDiversity}`,
        `stock phrases       ${clicheHits.length > 0 ? clicheHits.join(', ') : 'none'}`,
        `\n${methodologyNote}\n`,
      ].join('\n'),
      isReport: true,
    };
  },
};
