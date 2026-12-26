/** Self-test against the bundled golden fixtures, and repository instruction snippets. */
import { existsSync, readFileSync } from 'node:fs';
import process from 'node:process';
import fixtures from '../../core/src/fixtures/parity.json';
import { getOperation } from '../../core/src/integrity/operations';
import { type Command, type Finding, choice } from './run';

const SNIPPET_FILES = { claude: 'CLAUDE.md', codex: 'AGENTS.md', gemini: 'GEMINI.md' } as const;

const snippet = (version: string): string => `## Text integrity checks

After editing prose in \`*.md\` or \`*.tex\` that contains figures, dates or citations:

1. \`git show HEAD:<file> | npx -y ghostize@${version} fact-lock --original - --rewritten <file> --json\`
2. \`npx -y ghostize@${version} scrub --check <file> --json\`
3. If the file has a reference list: \`npx -y ghostize@${version} cite <file> --json\`

Exit 0: continue. Exit 1: fix the listed findings and rerun. Exit 2: correct the command.
Exit 3: report the failure; do not count it as a pass.
Intentional changes to a figure need the author's confirmation.
`;

/** Objects match as subsets, arrays by length and order, numbers within 0.001. */
function matches(actual: unknown, expected: unknown): boolean {
  if (Array.isArray(expected)) {
    return Array.isArray(actual) && actual.length === expected.length && expected.every((entry, i) => matches(actual[i], entry));
  }
  if (typeof expected === 'object' && expected !== null) {
    if (typeof actual !== 'object' || actual === null) return false;
    const fields = new Map<string, unknown>(Object.entries(actual));
    return Object.entries(expected).every(([key, entry]) => matches(fields.get(key), entry));
  }
  if (typeof expected === 'number') return typeof actual === 'number' && Math.abs(actual - expected) < 0.001;
  return actual === expected;
}

interface Check {
  readonly name: string;
  readonly ok: boolean;
  readonly detail: string;
}

function checkFixtures(): Check {
  const cases = [
    ...fixtures.factLock.map(({ id, original, rewritten, expected }) => ({ id, operation: 'compare_facts', input: { original, rewritten }, expected })),
    ...fixtures.hiddenCharacters.map(({ id, text, preserveFrench, ...expected }) => ({
      id, operation: 'clean_hidden_characters', input: { text, preserveFrench }, expected,
    })),
    ...fixtures.operations,
  ];
  const failed = cases.filter(({ operation, input, expected }) => {
    try {
      return !matches(getOperation(operation)?.run(input), expected);
    } catch {
      return true;
    }
  });
  const detail = `${cases.length - failed.length} of ${cases.length} cases pass`;
  return { name: 'fixtures', ok: failed.length === 0, detail: failed.length === 0 ? detail : `${detail}; failed: ${failed.map(({ id }) => id).join(', ')}` };
}

function checkVersion(version: string): Check {
  const manifest = new URL('../package.json', import.meta.url);
  if (!existsSync(manifest)) return { name: 'version', ok: true, detail: `${version} (standalone file)` };
  const installed: unknown = JSON.parse(readFileSync(manifest, 'utf8'));
  const found = typeof installed === 'object' && installed !== null && 'version' in installed ? String(installed.version) : 'missing';
  return { name: 'version', ok: found === version, detail: found === version ? version : `program is ${version}, package.json is ${found}` };
}

export const doctor = (version: string): Command => ({
  name: 'doctor',
  about: 'Check this installation, or print instructions for a coding agent',
  usage: `  ghostize doctor [--json]
  ghostize doctor --snippet claude|codex|gemini`,
  details: `CHECKS      Node version, package version, bundled test cases
SNIPPET     prints text for CLAUDE.md, AGENTS.md or GEMINI.md; never edits your files

EXIT CODES
  0 all checks pass   1 a check failed   2 bad command   3 internal error

EXAMPLE
  ghostize doctor --snippet codex >> AGENTS.md`,
  options: { snippet: { type: 'string' } },
  acceptsFile: false,
  run: async (values) => {
    const agent = choice(values, 'snippet', ['claude', 'codex', 'gemini'] as const);
    if (agent !== undefined) {
      const file = SNIPPET_FILES[agent];
      const text = snippet(version);
      return { exitCode: 0, summary: `Text for ${file}`, findings: [], result: { file, snippet: text }, text, isReport: false };
    }
    const major = Number(process.versions.node.split('.')[0]);
    const checks: readonly Check[] = [
      { name: 'node', ok: major >= 20, detail: `${process.versions.node}${major >= 20 ? '' : '; version 20 or later is required'}` },
      checkVersion(version),
      checkFixtures(),
    ];
    const failed = checks.filter(({ ok }) => !ok);
    return {
      exitCode: failed.length > 0 ? 1 : 0,
      summary: failed.length > 0 ? `${failed.length} of ${checks.length} checks failed` : `${checks.length} checks passed`,
      findings: failed.map(({ name, detail }): Finding => ({ code: 'DOCTOR_CHECK_FAILED', severity: 'error', message: `${name}: ${detail}` })),
      result: { checks },
      text: checks.map(({ name, ok, detail }) => `${ok ? 'ok  ' : 'FAIL'}  ${name.padEnd(8)}  ${detail}\n`).join(''),
      isReport: true,
    };
  },
});
