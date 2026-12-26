/** cite and apa7. */
import {
  buildAndLintIeee, buildChicagoTurabian, convertCseSystem, migrateApa6To7, parseReferenceLines,
} from '../../core/src/lib/citations-engine';
import type { ChicagoResult } from '../../core/src/lib/citations-engine';
import { checkCitations } from '../../core/src/lib/tools';
import { type Evaluate, direct } from './engine';
import { CliError, replaceFile } from './io';
import { type Command, type Finding, type Outcome, choice, editMode, plural, usageError } from './run';

const FORMATS = ['ieee', 'chicago-notes', 'chicago-author-date', 'cse-sequence', 'cse-name', 'cse-name-year'] as const;
type Format = (typeof FORMATS)[number];
const STYLES = ['auto', 'author-year', 'numeric'] as const;

const CSE_SYSTEMS = { 'cse-sequence': 'citation-sequence', 'cse-name': 'citation-name', 'cse-name-year': 'name-year' } as const;
/** The CSE converter slows down faster than linearly: under 3 s here, minutes at 2 MB. */
const MAX_CSE_CHARS = 500_000;

const lines = (values: readonly string[]): string => values.map((value) => `${value}\n`).join('');
const formatWarning = (message: string): Finding => ({ code: 'FORMAT_WARNING', severity: 'warning', message });

/**
 * Reference keys in the order the text cites them: \cite{key}, [@key] and @key,
 * or [1] and [2-4] as positions in the list when the text uses no keys.
 */
export function citedKeys(body: string, keys: readonly string[]): readonly string[] {
  const known = new Set(keys);
  const found: { readonly at: number; readonly key: string }[] = [];
  for (const { index, 1: list = '' } of body.matchAll(/\\[a-zA-Z]*cite[a-zA-Z]*\*?(?:\[[^\]]*\])*\{([^}]+)\}/gu)) {
    list.split(',').forEach((key, i) => found.push({ at: index + i / 1000, key: key.trim() }));
  }
  const brackets = [...body.matchAll(/\[[^\][]*@[^\][]*\]/gu)].map(({ index, 0: text }) => [index, index + text.length] as const);
  for (const { index, 1: key = '' } of body.matchAll(/(?<![\p{L}\p{N}._])@([\p{L}\p{N}_][\p{L}\p{N}_:.-]*[\p{L}\p{N}_]|[\p{L}\p{N}_])/gu)) {
    // Outside brackets, an unknown @name is more likely a handle than a citation.
    if (known.has(key) || brackets.some(([start, end]) => index > start && index < end)) found.push({ at: index, key });
  }
  if (found.length > 0) return found.sort((a, b) => a.at - b.at).map(({ key }) => key);

  return [...body.matchAll(/\[(\d{1,4}(?:\s*[-–,]\s*\d{1,4})*)\]/gu)].flatMap(({ 1: group = '' }) =>
    group.split(',').flatMap((part) => {
      const [first = 0, last = first] = part.split(/[-–]/u).map(Number);
      return keys.slice(Math.max(0, first - 1), last);
    }),
  );
}

function check(text: string, style: (typeof STYLES)[number]): Outcome {
  const { missingReference, neverCited, yearMismatch, hasReferencesSection } = checkCitations(text, style);
  const findings: readonly Finding[] = [
    ...missingReference.map((citation): Finding => ({
      code: 'CITE_MISSING_REFERENCE', severity: 'error', message: `${citation} has no entry in the reference list.`, before: citation,
    })),
    ...yearMismatch.map(({ citation, reference, citedYear, refYear }): Finding => ({
      code: 'CITE_YEAR_MISMATCH', severity: 'error', message: `${citation} says ${citedYear}, but the reference says ${refYear}.`, before: citedYear, after: refYear, reference,
    })),
    ...neverCited.map((reference): Finding => ({
      code: 'CITE_NEVER_CITED', severity: 'error', message: `Never cited: ${reference}`, reference,
    })),
  ];
  const summary = `${missingReference.length} missing, ${neverCited.length} never cited, ${plural(yearMismatch.length, 'year mismatch').replace(/hs$/u, 'hes')}`;
  return {
    exitCode: findings.length > 0 ? 1 : 0,
    summary,
    findings,
    result: { missingReference, neverCited, yearMismatch },
    text: `cite: ${summary}\n${lines(findings.map(({ message }) => `  ${message}`))}`,
    isReport: true,
    notes: hasReferencesSection ? [] : ['cite: no reference list found. It needs its own heading, such as "References".'],
  };
}

function format(body: string, references: string, target: Format, evaluate: Evaluate): Outcome {
  const outcome = (result: Outcome['result'], findings: readonly Finding[], formatted: string, extraNotes: readonly string[] = []): Outcome => {
    const errors = findings.filter(({ severity }) => severity === 'error').length;
    return {
      exitCode: errors > 0 ? 1 : 0,
      summary: `${plural(errors, 'error')}, ${plural(findings.length - errors, 'warning')}`,
      findings,
      result,
      text: formatted,
      isReport: false,
      notes: [...findings.map(({ code, severity, message }) => `${severity} ${code}: ${message}`), ...extraNotes],
    };
  };

  switch (target) {
    case 'ieee': {
      const result = evaluate('lint_ieee_references', { body, references }, [body, references], () => {
        const { formattedList, issues, errorCount, warningCount } = buildAndLintIeee(body, references);
        return { formattedList, issues, errorCount, warningCount };
      });
      const findings = result.issues.map(({ severity, code, message, refKey }): Finding => ({
        code, severity, message, ...(refKey === undefined ? {} : { reference: refKey }),
      }));
      return outcome(result, findings, lines(result.formattedList));
    }
    case 'chicago-notes':
    case 'chicago-author-date': {
      const notesMode = target === 'chicago-notes';
      const keys = parseReferenceLines(references).map(({ key }) => key);
      const cited = citedKeys(body, keys);
      const citationOrder = cited.length > 0 ? cited : keys;
      const mode = notesMode ? 'notes-bib' : 'author-date';
      const build = (): Pick<ChicagoResult, 'sequence' | 'bibliography' | 'authorDateCites' | 'warnings'> => {
        const { sequence, bibliography, authorDateCites, warnings } = buildChicagoTurabian(references, citationOrder, mode);
        return { sequence, bibliography, authorDateCites, warnings };
      };
      // The operation takes at most 1,000 citations of up to 200 characters; a long text can have more.
      const fits = citationOrder.length <= 1000 && citationOrder.every((key) => key !== '' && key.length <= 200);
      const result = (fits ? evaluate : direct)(
        'format_chicago_references', { references, citationOrder, mode }, [references, ...citationOrder], build,
      );
      const { sequence, bibliography, authorDateCites, warnings } = result;
      const citations = notesMode ? sequence.map(({ noteNumber, noteText }) => `${noteNumber}. ${noteText}`) : authorDateCites;
      return outcome(
        result,
        warnings.map(formatWarning),
        `${lines(citations)}\n${lines(bibliography)}`,
        cited.length > 0 ? [] : ['cite: no \\cite{key}, [@key] or [1] citations found, so each reference is used once, in list order.'],
      );
    }
    default: {
      if (body.length + references.length > MAX_CSE_CHARS) {
        throw new CliError(2, 'INPUT_TOO_LARGE', 'CSE conversion accepts up to 500,000 characters in total.', 'Split the text by section.');
      }
      const system = CSE_SYSTEMS[target];
      const result = evaluate('convert_cse_references', { body, references, system }, [body, references], () => {
        const { convertedBody, convertedReferences, mapping, warnings } = convertCseSystem(body, references, system);
        return { convertedBody, convertedReferences, mapping, warnings };
      });
      return outcome(result, result.warnings.map(formatWarning), lines(result.convertedReferences));
    }
  }
}

export const cite = (evaluate: Evaluate): Command => ({
  name: 'cite',
  about: 'Match citations with references, or format a reference list',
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
  options: { style: { type: 'string' }, format: { type: 'string' }, references: { type: 'string' } },
  acceptsFile: true,
  run: async (values, file, inputs) => {
    const style = choice(values, 'style', STYLES);
    const target = choice(values, 'format', FORMATS);
    const { references } = values;
    if (target === undefined) {
      if (references !== undefined) throw usageError('--references needs --format.', 'Example: --format ieee --references refs.bib');
      return check(await inputs.read(file), style ?? 'auto');
    }
    if (style !== undefined) throw usageError('--style cannot be combined with --format.', 'Remove --style.');
    if (typeof references !== 'string') throw usageError('--format needs --references FILE.', 'Example: --format ieee --references refs.bib');
    return format(await inputs.read(file), await inputs.read(references), target, evaluate);
  },
});

export const apa7: Command = {
  name: 'apa7',
  about: 'Migrate an APA 6 reference list to APA 7',
  usage: '  ghostize apa7 [FILE|-] [--check | --write] [--json]',
  details: `INPUT       a reference list only, one reference per line
MODES       default prints the migrated list; --check only reports; --write edits FILE
CHANGES     DOI links, publisher locations, "Retrieved from", ampersands
REVIEW      shortened author lists and missing issue numbers are reported, never guessed

EXIT CODES
  0 nothing to do, or migration finished   1 --check found lines to fix or review
  2 bad input                              3 internal error

EXAMPLE
  ghostize apa7 --check references.txt --json`,
  options: { check: { type: 'boolean' }, write: { type: 'boolean' } },
  acceptsFile: true,
  run: async (values, file, inputs) => {
    const mode = editMode(values, file);
    const text = await inputs.read(file);
    const { migratedText, lines: migrated, fixedCount, reviewCount } = migrateApa6To7(text);
    const findings = migrated.flatMap(({ lineNumber, original, migrated: after, changes }) =>
      changes.map(({ ruleId, severity, label, explanation }): Finding => ({
        code: ruleId,
        severity: severity === 'fixed' ? 'error' : 'warning',
        message: `Line ${lineNumber}: ${label}. ${explanation}`,
        line: lineNumber,
        before: original,
        ...(severity === 'fixed' ? { after } : {}),
      })),
    );
    // The engine joins lines with \n. Keep Windows line endings so --write changes only the references.
    const output = /\r\n/u.test(text) && !/(?<!\r)\n/u.test(text) ? migratedText.replaceAll('\n', '\r\n') : migratedText;
    if (mode === 'write' && output !== text) await replaceFile(file, output);
    const summary = `${plural(fixedCount, 'line')} ${mode === 'check' ? 'to fix' : 'fixed'}, ${reviewCount} to review`;
    const messages = findings.map(({ message }) => `  ${message}`);
    return {
      exitCode: mode === 'check' && findings.length > 0 ? 1 : 0,
      summary,
      findings,
      result: { migratedText, lines: migrated, fixedCount, reviewCount },
      ...(mode === 'check'
        ? { text: `apa7: ${summary}\n${lines(messages)}`, isReport: true }
        : { text: mode === 'write' ? '' : output, isReport: false, notes: [`apa7: ${summary}`, ...messages] }),
    };
  },
};
