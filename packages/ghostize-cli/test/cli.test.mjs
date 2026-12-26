/** Runs the built CLI as a child process, the way a shell or an agent does. */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  chmodSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const CLI = fileURLToPath(new URL('../dist/cli.js', import.meta.url));
const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
const fixtures = JSON.parse(readFileSync(new URL('../../core/src/fixtures/parity.json', import.meta.url), 'utf8'));
const COMMANDS = ['scrub', 'fact-lock', 'rhythm', 'cite', 'apa7', 'mcp', 'doctor'];

const work = mkdtempSync(path.join(tmpdir(), 'ghostize-cli-'));
after(() => rmSync(work, { recursive: true }));
let counter = 0;
const file = (content, name = `input-${counter++}.md`) => {
  const target = path.join(work, name);
  writeFileSync(target, content);
  return target;
};

const run = (args, { input = '', env = {}, cwd = work } = {}) => {
  const { status, stdout, stderr } = spawnSync(process.execPath, [CLI, ...args], {
    input, cwd, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, env: { ...process.env, ...env },
  });
  return { status, stdout, stderr };
};

/** Runs with --json and checks the parts of the envelope that never vary. */
const json = (args, options) => {
  const { status, stdout, stderr } = run([...args, '--json'], options);
  const envelope = JSON.parse(stdout);
  assert.deepEqual(Object.keys(envelope), ['schema', 'tool', 'version', 'ok', 'exitCode', 'summary', 'findings', 'result', 'error']);
  assert.equal(envelope.schema, 'ghostize.result/v1');
  assert.equal(envelope.version, pkg.version);
  assert.equal(envelope.exitCode, status);
  assert.equal(envelope.ok, status === 0);
  assert.equal(stderr, '', 'stderr stays empty with --json');
  if (status >= 2) {
    assert.equal(envelope.result, null);
    assert.deepEqual(Object.keys(envelope.error), ['code', 'message', 'hint']);
  } else {
    assert.equal(envelope.error, null);
  }
  for (const { code, severity, message } of envelope.findings) {
    assert.ok(code && message && ['error', 'warning'].includes(severity));
  }
  return envelope;
};
const fails = (args, code, options, exitCode = 2) => {
  const envelope = json(args, options);
  assert.equal(envelope.exitCode, exitCode);
  assert.equal(envelope.error.code, code);
  const plain = run(args, options);
  assert.equal(plain.status, exitCode);
  assert.equal(plain.stdout, '', 'errors go to stderr');
  assert.ok(plain.stderr.includes(envelope.error.message));
};
const codes = ({ findings }) => findings.map(({ code }) => code);

/** Calls tools through `ghostize mcp`. */
const mcpCalls = (calls) => {
  const input = calls
    .map(({ name, args }, id) => `${JSON.stringify({ jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: args } })}\n`)
    .join('');
  const { status, stdout, stderr } = run(['mcp'], { input });
  assert.equal(status, 0);
  assert.equal(stderr, '');
  return stdout.trim().split('\n').map((line) => JSON.parse(line).result.structuredContent);
};

function matches(actual, expected, at = 'result') {
  if (Array.isArray(expected)) {
    assert.equal(actual?.length, expected.length, `${at}.length`);
    expected.forEach((entry, i) => matches(actual[i], entry, `${at}[${i}]`));
  } else if (typeof expected === 'object' && expected !== null) {
    for (const [key, entry] of Object.entries(expected)) matches(actual?.[key], entry, `${at}.${key}`);
  } else if (typeof expected === 'number') {
    assert.ok(Math.abs(actual - expected) < 0.001, `${at}: ${actual} is not ${expected}`);
  } else {
    assert.equal(actual, expected, at);
  }
}

describe('help and usage', () => {
  test('--help lists every command and --version matches package.json', () => {
    const { status, stdout, stderr } = run(['--help']);
    assert.equal(status, 0);
    assert.equal(stderr, '');
    for (const name of COMMANDS) assert.match(stdout, new RegExp(`^  ${name} `, 'mu'));
    assert.deepEqual(run(['--version']), { status: 0, stdout: `${pkg.version}\n`, stderr: '' });
  });
  for (const name of COMMANDS) {
    test(`${name} --help`, () => {
      const { status, stdout, stderr } = run([name, '--help']);
      assert.equal(status, 0);
      assert.equal(stderr, '');
      assert.match(stdout, /Runs locally\. No network\.\n\nUSAGE\n {2}ghostize /u);
      assert.ok(stdout.split('\n').every((line) => line.length <= 100), 'lines stay short');
    });
  }
  test('bad commands exit 2', () => {
    fails([], 'USAGE');
    fails(['humanize'], 'USAGE');
    fails(['scrub', '--nope'], 'USAGE', { input: 'a' });
    fails(['scrub', 'a.md', 'b.md'], 'USAGE');
    fails(['doctor', 'extra'], 'USAGE');
    fails(['mcp'].concat('--nope'), 'USAGE');
    assert.equal(run(['mcp', '--json']).status, 2);
  });
  test('global flags work before the command', () => {
    const { status, stdout } = run(['--json', 'scrub', '--check'], { input: 'a' });
    assert.equal(status, 0);
    assert.equal(JSON.parse(stdout).tool, 'scrub');
  });
});

describe('scrub', () => {
  const dirty = 'one\u200b two\u202fthree\n';
  test('prints cleaned text from stdin and nothing else', () => {
    const { status, stdout, stderr } = run(['scrub'], { input: dirty });
    assert.equal(status, 0);
    assert.equal(stdout, 'one two three\n');
    assert.match(stderr, /2 hidden characters cleaned/u);
    assert.equal(run(['scrub', '-', '--quiet'], { input: dirty }).stderr, '');
  });
  test('--check exits 1 and leaves the file alone', () => {
    const target = file(dirty);
    const report = json(['scrub', '--check', target]);
    assert.equal(report.exitCode, 1);
    assert.deepEqual(codes(report), ['CHAR_HIDDEN', 'CHAR_HIDDEN']);
    assert.equal(readFileSync(target, 'utf8'), dirty);
    assert.equal(run(['scrub', '--check', file('clean\n')]).status, 0);
    const quiet = run(['scrub', '--check', '--quiet', target]);
    assert.deepEqual(quiet, { status: 1, stdout: '', stderr: '' });
  });
  test('kept characters are not findings', () => {
    const report = json(['scrub', '--check'], { input: '\u{1F468}\u200D\u{1F469}' });
    assert.equal(report.exitCode, 0);
    assert.equal(report.result.countsByFamily['zero-width'], 1);
  });
  test('a removable character after 100 kept ones still fails the check', () => {
    const report = json(['scrub', '--check'], { input: `${'\u{1F468}\u200D\u{1F469} '.repeat(101)}a\u200bb` });
    assert.equal(report.exitCode, 1);
    assert.equal(report.result.hits.length, 100);
    assert.deepEqual(codes(report), ['CHAR_HIDDEN']);
  });
  test('--no-preserve-french', () => {
    assert.equal(run(['scrub'], { input: 'Oui\u202f!' }).stdout, 'Oui\u202f!');
    assert.equal(run(['scrub', '--no-preserve-french'], { input: 'Oui\u202f!' }).stdout, 'Oui !');
  });
  test('a byte order mark is found; an empty file is clean', () => {
    assert.equal(json(['scrub', '--check', file('\ufeffhi')]).exitCode, 1);
    assert.equal(json(['scrub', '--check', file('')]).exitCode, 0);
  });
  test('--write keeps the mode, follows symlinks and leaves no temporary file', () => {
    const directory = path.join(work, 'write');
    mkdirSync(directory);
    const target = path.join(directory, 'real.md');
    const link = path.join(directory, 'link.md');
    writeFileSync(target, dirty);
    chmodSync(target, 0o640);
    symlinkSync(target, link);
    const { status, stdout } = run(['scrub', '--write', link]);
    assert.equal(status, 0);
    assert.equal(stdout, '');
    assert.equal(readFileSync(target, 'utf8'), 'one two three\n');
    assert.equal(statSync(target).mode & 0o777, 0o640);
    assert.ok(lstatSync(link).isSymbolicLink());
    assert.deepEqual(readdirSync(directory).sort(), ['link.md', 'real.md']);
  });
  test('--write rejects stdin and --check', () => {
    fails(['scrub', '--write'], 'USAGE', { input: 'a' });
    fails(['scrub', '--write', '--check', file('a')], 'USAGE');
  });
});

describe('fact-lock', () => {
  test('matches the documented contract example', () => {
    const report = json(['fact-lock', '--original', file('Dose was 12 mg.'), '--rewritten', file('Dose was 21 mg.')]);
    assert.deepEqual(report, {
      schema: 'ghostize.result/v1',
      tool: 'fact-lock',
      version: pkg.version,
      ok: false,
      exitCode: 1,
      summary: '1 altered, 0 dropped, 0 added',
      findings: [{ code: 'FACT_ALTERED', severity: 'error', message: 'Quantity changed from "12 mg" to "21 mg".', before: '12 mg', after: '21 mg' }],
      result: { passed: false, keptCount: 0, dropped: [], altered: [{ type: 'quantity', before: '12 mg', after: '21 mg' }], added: [] },
      error: null,
    });
  });
  test('reads either side from stdin, but not both', () => {
    const same = file('Up 5%.');
    assert.equal(run(['fact-lock', '--original', '-', '--rewritten', same], { input: 'Up 5 percent.' }).status, 0);
    assert.equal(run(['fact-lock', '--original', same, '--rewritten', '-'], { input: 'Up 6%.' }).status, 1);
    fails(['fact-lock', '--original', '-', '--rewritten', '-'], 'STDIN_USED_TWICE', { input: 'a' });
  });
  test('dropped and added facts have their own codes', () => {
    const report = json(['fact-lock', '--original', file('Costs $5 (Lee, 2019).'), '--rewritten', file('Costs $5, up 9%.')]);
    assert.deepEqual(codes(report).sort(), ['FACT_ADDED', 'FACT_DROPPED']);
  });
  test('an empty side is an error, never a pass', () => {
    fails(['fact-lock', '--original', '-', '--rewritten', file('No figures.')], 'EMPTY_INPUT', { input: '' });
    fails(['fact-lock', '--original', file('a')], 'USAGE');
  });
});

describe('rhythm', () => {
  test('describes and never fails', () => {
    const { status, stdout } = run(['rhythm'], { input: 'The cat sat down. The dog ran off. The bird flew up.' });
    assert.equal(status, 0);
    assert.match(stdout, /sentences +3\n/u);
    assert.match(stdout, /cannot establish who or what wrote a text/u);
    assert.deepEqual(json(['rhythm'], { input: 'Stop. Furthermore, it ended.' }).findings, []);
  });
});

const BIB = fixtures.operations.find(({ id }) => id === 'ieee-clean').input.references;

describe('cite', () => {
  const paper = 'Memory helps (Smith, 2020). Others disagree (Lee, 2019). Rest helps (Diaz, 2018).\n\nReferences\nSmith, J. (2020). Memory. Journal A.\nDiaz, M. (2017). Rest. Journal B.\nPatel, R. (2015). Unused. Journal C.\n';
  test('reports missing, uncited and mismatched entries', () => {
    const report = json(['cite', file(paper)]);
    assert.equal(report.exitCode, 1);
    assert.deepEqual(codes(report), ['CITE_MISSING_REFERENCE', 'CITE_YEAR_MISMATCH', 'CITE_NEVER_CITED']);
    assert.equal(run(['cite'], { input: 'One (Lee, 2019).\n\nReferences\nLee, A. (2019). Rest. Journal B.\n' }).status, 0);
  });
  test('says when there is no reference list', () => {
    assert.match(run(['cite'], { input: 'One (Lee, 2019).' }).stderr, /no reference list found/u);
  });
  test('--format ieee: errors exit 1, warnings exit 0', () => {
    const references = file(BIB);
    const wrong = json(['cite', '--format', 'ieee', '--references', references], { input: 'First [2], then [1], then [3].' });
    assert.equal(wrong.exitCode, 1);
    assert.deepEqual(codes(wrong), ['OUT_OF_ORDER', 'MISSING_REF']);
    const warning = json(['cite', '--format', 'ieee', '--references', references], { input: 'Only [1].' });
    assert.equal(warning.exitCode, 0);
    assert.deepEqual(codes(warning), ['UNCITED_ENTRY']);
    const clean = run(['cite', '--format', 'ieee', '--references', references], { input: 'First [1], then [2].' });
    assert.equal(clean.stderr, '');
    assert.match(clean.stdout, /^\[1\] .+\n\[2\] .+\n$/u);
  });
  test('--format chicago takes the citation order from the text', () => {
    const references = file(BIB);
    const order = (body) => json(['cite', '--format', 'chicago-notes', '--references', references], { input: body }).result.sequence.map(({ sourceKey, kind }) => `${sourceKey}:${kind}`);
    const expected = ['lee2019:full', 'smith2020:full', 'lee2019:short'];
    assert.deepEqual(order('\\cite{lee2019}, \\autocite[12]{smith2020,lee2019}'), expected);
    assert.deepEqual(order('A [@lee2019; see @smith2020, p. 3]. B @lee2019. Mail me@lee2019 or @someone.'), expected);
    assert.deepEqual(order('A [2]. B [1-2].'), expected);
    assert.deepEqual(order('No citations.'), ['smith2020:full', 'lee2019:full']);
    const unknown = json(['cite', '--format', 'chicago-author-date', '--references', references], { input: '\\cite{lee2019} \\cite{ghost}' });
    assert.equal(unknown.exitCode, 0);
    assert.deepEqual(unknown.result.authorDateCites, ['(Lee 2019)']);
    assert.ok(unknown.findings.some(({ code, message }) => code === 'FORMAT_WARNING' && message.includes('ghost')));
  });
  test('--format cse-*', () => {
    const { input } = fixtures.operations.find(({ operation }) => operation === 'convert_cse_references');
    for (const name of ['cse-sequence', 'cse-name', 'cse-name-year']) {
      const { status, stdout } = run(['cite', '--format', name, '--references', file(input.references)], { input: input.body });
      assert.equal(status, 0);
      assert.equal(stdout.trim().split('\n').length, 2);
    }
    fails(['cite', '--format', 'cse-name', '--references', file(BIB)], 'INPUT_TOO_LARGE', { input: 'a'.repeat(500_001) });
  });
  test('bad flag combinations exit 2', () => {
    const paperFile = file(paper);
    fails(['cite', paperFile, '--style', 'mla'], 'USAGE');
    fails(['cite', paperFile, '--format', 'ieee'], 'USAGE');
    fails(['cite', paperFile, '--references', paperFile], 'USAGE');
    fails(['cite', paperFile, '--format', 'ieee', '--references', paperFile, '--style', 'numeric'], 'USAGE');
    fails(['cite', '--format', 'ieee', '--references', '-'], 'STDIN_USED_TWICE', { input: 'a' });
  });
});

describe('apa7', () => {
  const old = 'Smith, J. (2020). Memory. New York, NY: Rest Press. doi:10.1000/xyz123\nLee, A. (2019). Sleep. Journal of Rest, 4, 10-20.\n';
  test('migrates, checks and writes', () => {
    const { status, stdout, stderr } = run(['apa7'], { input: old });
    assert.equal(status, 0);
    assert.match(stdout, /^Smith, J\. \(2020\)\. Memory\. Rest Press\. https:\/\/doi\.org\/10\.1000\/xyz123\nLee/u);
    assert.match(stderr, /1 line fixed, 1 to review/u);
    const target = file(old);
    const report = json(['apa7', '--check', target]);
    assert.equal(report.exitCode, 1);
    assert.deepEqual(codes(report).sort(), ['APA7-CITY', 'APA7-DOI', 'APA7-ISSUE']);
    assert.equal(readFileSync(target, 'utf8'), old);
    assert.equal(run(['apa7', '--write', target]).status, 0);
    assert.equal(readFileSync(target, 'utf8'), stdout);
    assert.equal(run(['apa7', '--check'], { input: 'Lee, A. (2019). Rest. Rest Press.\n' }).status, 0);
  });
  test('keeps Windows line endings', () => {
    const { stdout } = run(['apa7'], { input: old.replaceAll('\n', '\r\n') });
    assert.equal(stdout.match(/\r\n/gu).length, 2);
  });
});

describe('mcp', () => {
  test('speaks both protocol eras', () => {
    const meta = { 'io.modelcontextprotocol/protocolVersion': '2026-07-28', 'io.modelcontextprotocol/clientCapabilities': {} };
    const input = [
      { jsonrpc: '2.0', id: 1, method: 'server/discover', params: { _meta: meta } },
      { jsonrpc: '2.0', id: 2, method: 'initialize', params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 't', version: '1' } } },
      { jsonrpc: '2.0', method: 'notifications/initialized' },
      { jsonrpc: '2.0', id: 3, method: 'tools/list' },
    ].map((message) => `${JSON.stringify(message)}\n`).join('');
    const { status, stdout } = run(['mcp'], { input });
    assert.equal(status, 0);
    const [discover, initialize, list, ...rest] = stdout.trim().split('\n').map((line) => JSON.parse(line));
    assert.deepEqual(discover.result.supportedVersions, ['2026-07-28']);
    assert.equal(initialize.result.protocolVersion, '2025-11-25');
    assert.equal(initialize.result.serverInfo.version, pkg.version);
    assert.equal(list.result.tools.length, 10);
    assert.deepEqual(rest, []);
  });
});

describe('doctor', () => {
  test('passes on this installation', () => {
    const report = json(['doctor']);
    assert.equal(report.exitCode, 0);
    assert.deepEqual(report.result.checks.map(({ name, ok }) => [name, ok]), [['node', true], ['version', true], ['fixtures', true]]);
  });
  test('exits 1 when the package version does not match', () => {
    const copy = path.join(work, 'mismatch');
    mkdirSync(path.join(copy, 'dist'), { recursive: true });
    writeFileSync(path.join(copy, 'dist/cli.js'), readFileSync(CLI));
    writeFileSync(path.join(copy, 'package.json'), '{"type":"module","version":"9.9.9"}');
    const { status, stdout } = spawnSync(process.execPath, [path.join(copy, 'dist/cli.js'), 'doctor', '--json'], { encoding: 'utf8' });
    assert.equal(status, 1);
    assert.deepEqual(codes(JSON.parse(stdout)), ['DOCTOR_CHECK_FAILED']);
  });
  test('--snippet prints the same body for each agent', () => {
    const texts = ['claude', 'codex', 'gemini'].map((agent) => run(['doctor', '--snippet', agent]));
    for (const { status, stdout, stderr } of texts) {
      assert.equal(status, 0);
      assert.equal(stderr, '');
      assert.equal(stdout, texts[0].stdout);
      assert.match(stdout, new RegExp(`^## Text integrity checks[\\s\\S]*ghostize@${pkg.version.replaceAll('.', '\\.')} fact-lock`, 'u'));
    }
    fails(['doctor', '--snippet', 'other'], 'USAGE');
  });
});

describe('input errors exit 2', () => {
  test('missing file, directory, invalid UTF-8, too large', () => {
    fails(['scrub', path.join(work, 'missing.md')], 'FILE_NOT_FOUND');
    fails(['scrub', work], 'NOT_A_FILE');
    fails(['scrub', file(Buffer.from([0x61, 0xff, 0x62]))], 'INVALID_UTF8');
    const limit = 2 * 1024 * 1024;
    fails(['scrub', file('a'.repeat(limit + 1))], 'INPUT_TOO_LARGE');
    fails(['scrub'], 'INPUT_TOO_LARGE', { input: 'a'.repeat(limit + 1) });
    assert.equal(run(['scrub'], { input: 'a'.repeat(limit) }).stdout.length, limit, 'large output is not truncated');
  });
  test('extreme runs are rejected quickly at any size', () => {
    fails(['rhythm'], 'INVALID_INPUT', { input: `x ${'a'.repeat(1000)}` });
    fails(['rhythm'], 'EXTREME_RUN', { input: `x ${' '.repeat(500_000)}` });
    fails(['cite', '--format', 'ieee', '--references', file(BIB)], 'EXTREME_RUN', { input: `x ${'\n'.repeat(500_000)}` });
  });
  test('files beyond the 40,000-character MCP cap still work', () => {
    const small = 'First [1], then [2]. The plain text goes on for a while.\n';
    const large = small.repeat(1000);
    const commands = [
      ['rhythm'], ['scrub'], ['cite'], ['apa7'],
      ...['ieee', 'chicago-notes', 'cse-name-year'].map((name) => ['cite', '--format', name, '--references', file(BIB)]),
    ];
    for (const args of commands) {
      const [a, b] = [small, large].map((input) => json(args, { input }));
      assert.ok(b.exitCode < 2, args.join(' '));
      assert.deepEqual(Object.keys(b.result).sort(), Object.keys(a.result).sort());
    }
    const paper = file(large);
    assert.equal(json(['fact-lock', '--original', paper, '--rewritten', paper]).exitCode, 0);
  });
  const python = spawnSync('python3', ['-c', 'import pty']).status === 0;
  test('a terminal on stdin prints usage instead of waiting', { skip: !python && 'needs python3' }, () => {
    const code = 'import os,pty,sys\nstatus=pty.spawn(sys.argv[1:], lambda fd: os.read(fd, 1024))\nsys.exit(os.waitstatus_to_exitcode(status))';
    const { status, stdout } = spawnSync('python3', ['-c', code, process.execPath, CLI, 'scrub'], { encoding: 'utf8', timeout: 10_000 });
    assert.equal(status, 2);
    assert.match(stdout, /Usage:\s+ghostize scrub/u);
  });
});

describe('internal errors exit 3', () => {
  test('an unwritable file', { skip: process.getuid?.() === 0 && 'root can write anything' }, () => {
    const target = file('a\u200bb');
    chmodSync(target, 0o444);
    fails(['scrub', '--write', target], 'WRITE_FAILED', {}, 3);
    assert.equal(readFileSync(target, 'utf8'), 'a\u200bb');
  });
  test('an unexpected exception', () => {
    const breakage = 'data:text/javascript,String.prototype.matchAll=()=>{throw new Error("broken")}';
    const args = ['fact-lock', '--original', file('Up 5%.'), '--rewritten', file('Up 5%.')];
    fails(args, 'INTERNAL_ERROR', { env: { NODE_OPTIONS: `--import=${breakage.replaceAll('"', '%22').replaceAll(' ', '%20')}` } }, 3);
  });
});

describe('parity fixtures', () => {
  for (const { id, original, rewritten, expected } of fixtures.factLock) {
    test(`facts: ${id}`, () => {
      const report = json(['fact-lock', '--original', file(original), '--rewritten', '-'], { input: rewritten });
      const { keptCount, ...result } = report.result;
      assert.ok(Number.isInteger(keptCount));
      assert.deepEqual(result, expected);
      assert.equal(report.exitCode, expected.passed ? 0 : 1);
    });
  }
  test('fact keys: equal keys, and only those, count as the same fact', () => {
    const calls = fixtures.factKeys.flatMap((a) => fixtures.factKeys.filter(({ type }) => type === a.type).map((b) => ({ a, b })));
    const results = mcpCalls(calls.map(({ a, b }) => ({ name: 'compare_facts', args: { original: a.text, rewritten: b.text } })));
    calls.forEach(({ a, b }, i) => assert.equal(results[i].passed, a.key === b.key, `${a.text} vs ${b.text}`));
  });
  for (const { id, text, preserveFrench, cleanedText, countsByFamily } of fixtures.hiddenCharacters) {
    test(`hidden: ${id}`, () => {
      const flags = preserveFrench ? [] : ['--no-preserve-french'];
      matches(json(['scrub', ...flags], { input: text }).result, { cleanedText, countsByFamily });
      assert.equal(run(['scrub', ...flags], { input: text }).stdout, cleanedText);
    });
  }

  const FORMATS = {
    'notes-bib': 'chicago-notes', 'author-date': 'chicago-author-date',
    'citation-sequence': 'cse-sequence', 'citation-name': 'cse-name', 'name-year': 'cse-name-year',
  };
  const viaCommand = {
    analyze_writing_rhythm: ({ text }) => json(['rhythm'], { input: text }),
    check_citations: ({ text, style }) => json(['cite', '--style', style], { input: text }),
    lint_ieee_references: ({ body, references }) => json(['cite', '--format', 'ieee', '--references', file(references)], { input: body }),
    format_chicago_references: ({ references, citationOrder, mode }) =>
      json(['cite', '--format', FORMATS[mode], '--references', file(references)], { input: citationOrder.map((key) => `\\cite{${key}}`).join(' ') }),
    convert_cse_references: ({ body, references, system }) => json(['cite', '--format', FORMATS[system], '--references', file(references)], { input: body }),
    migrate_apa6_to_apa7: ({ references }) => json(['apa7'], { input: references }),
  };
  for (const { id, operation, input, expected } of fixtures.operations) {
    test(`${operation}: ${id}`, () => {
      const [structuredContent] = mcpCalls([{ name: operation, args: input }]);
      matches(structuredContent, expected);
      // Two operations have no command of their own; `ghostize mcp` serves them.
      const report = viaCommand[operation]?.(input);
      if (report) assert.deepEqual(report.result, structuredContent, 'result equals structuredContent');
    });
  }
  test('scrub and fact-lock results equal structuredContent', () => {
    const text = 'a\u200bb\u202fc';
    const pair = { original: 'Up 5% (Lee, 2019).', rewritten: 'Up 6%.' };
    const [scrubbed, compared] = mcpCalls([{ name: 'clean_hidden_characters', args: { text } }, { name: 'compare_facts', args: pair }]);
    assert.deepEqual(json(['scrub'], { input: text }).result, scrubbed);
    assert.deepEqual(json(['fact-lock', '--original', file(pair.original), '--rewritten', file(pair.rewritten)]).result, compared);
  });
});

test('the bundle has no network code and no runtime dependencies', () => {
  assert.equal(pkg.dependencies, undefined);
  const source = readFileSync(CLI, 'utf8');
  const modules = [...source.matchAll(/^import .* from "([^"]+)";$/gmu)].map(([, name]) => name);
  const allowed = ['node:crypto', 'node:fs', 'node:fs/promises', 'node:path', 'node:process', 'node:util'];
  assert.deepEqual(modules.filter((name) => !allowed.includes(name)), []);
  assert.doesNotMatch(source, /\bfetch\s*\(|\brequire\s*\(|\bimport\s*\(/u);
});

test('the citation-lint skill carries the current build', () => {
  const root = fileURLToPath(new URL('..', import.meta.url));
  const build = pkg.scripts['build:skill'].replace('esbuild ', '').replace(/ --outfile=\S+/u, '').split(' ');
  const { status, stdout, stderr } = spawnSync(path.join(root, 'node_modules/.bin/esbuild'), build, { cwd: root, encoding: 'utf8' });
  assert.equal(status, 0, stderr);
  const committed = readFileSync(path.join(root, '../../skills/citation-lint/scripts/citation_lint.mjs'), 'utf8');
  assert.ok(stdout === committed, 'run: npm run build:skill && node ../../scripts/sync-skills.mjs');
});
