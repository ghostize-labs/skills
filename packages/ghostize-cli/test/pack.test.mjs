/** Packs the package, installs the tarball outside the repository and runs it there. */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const PACKAGE = fileURLToPath(new URL('..', import.meta.url));
// Not os.tmpdir(): the point is a short, plain path that shares nothing with the repository.
const outside = mkdtempSync('/tmp/ghostize-pack-');
after(() => rmSync(outside, { recursive: true }));

const run = (command, args, options = {}) => {
  const { status, stdout, stderr, error } = spawnSync(command, args, { cwd: outside, encoding: 'utf8', ...options });
  if (error) throw error;
  return { status, stdout, stderr };
};
const ghostize = (args, options) => run(path.join(outside, 'node_modules/.bin/ghostize'), args, options);
let packed;

before(() => {
  const pack = run('npm', ['pack', '--json', '--ignore-scripts', '--pack-destination', outside], { cwd: PACKAGE });
  assert.equal(pack.status, 0, pack.stderr);
  const report = JSON.parse(pack.stdout);
  packed = Array.isArray(report) ? report[0] : Object.values(report)[0];
  writeFileSync(path.join(outside, 'package.json'), '{"private":true}');
  const install = run('npm', ['install', '--offline', '--ignore-scripts', '--no-audit', '--no-fund', path.join(outside, packed.filename)]);
  assert.equal(install.status, 0, install.stderr);
});

test('the tarball holds only what users need', () => {
  assert.deepEqual(packed.files.map((entry) => entry.path).sort(), ['LICENSE', 'README.md', 'dist/cli.js', 'package.json']);
});

test('the installed binary works outside the repository', () => {
  const doctor = ghostize(['doctor', '--json']);
  assert.equal(doctor.status, 0, doctor.stderr);
  assert.equal(JSON.parse(doctor.stdout).ok, true);
  writeFileSync(path.join(outside, 'a.txt'), 'Dose was 12 mg.');
  writeFileSync(path.join(outside, 'b.txt'), 'Dose was 21 mg.');
  const changed = ghostize(['fact-lock', '--original', 'a.txt', '--rewritten', 'b.txt', '--json']);
  assert.equal(changed.status, 1);
  assert.equal(JSON.parse(changed.stdout).findings[0].code, 'FACT_ALTERED');
  assert.equal(ghostize(['scrub'], { input: 'a\u200bb' }).stdout, 'ab');
  assert.equal(ghostize(['scrub', 'missing.txt']).status, 2);
});

test('npx runs it, and ghostize mcp answers', () => {
  const input = '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-11-25"}}\n';
  const { status, stdout } = run('npx', ['--no-install', 'ghostize', 'mcp'], { input });
  assert.equal(status, 0);
  assert.equal(JSON.parse(stdout).result.protocolVersion, '2025-11-25');
});
