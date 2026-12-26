/** Packs the package, installs the tarball outside the repository and talks to it there. */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const PACKAGE = fileURLToPath(new URL('..', import.meta.url));
const outside = mkdtempSync('/tmp/ghostize-mcp-pack-');
after(() => rmSync(outside, { recursive: true }));
const run = (command, args, options = {}) => spawnSync(command, args, { cwd: outside, encoding: 'utf8', ...options });

test('the packed tarball installs and serves outside the repository', () => {
  const pack = run('npm', ['pack', '--json', '--ignore-scripts', '--pack-destination', outside], { cwd: PACKAGE });
  assert.equal(pack.status, 0, pack.stderr);
  const report = JSON.parse(pack.stdout);
  const { filename, files } = Array.isArray(report) ? report[0] : Object.values(report)[0];
  assert.deepEqual(files.map((entry) => entry.path).sort(), ['LICENSE', 'README.md', 'dist/index.js', 'package.json']);

  writeFileSync(path.join(outside, 'package.json'), '{"private":true}');
  const install = run('npm', ['install', '--offline', '--ignore-scripts', '--no-audit', '--no-fund', path.join(outside, filename)]);
  assert.equal(install.status, 0, install.stderr);

  const server = run(path.join(outside, 'node_modules/.bin/ghostize-mcp'), [], {
    input: '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-11-25"}}\n{"jsonrpc":"2.0","id":2,"method":"tools/list"}\n',
  });
  assert.equal(server.status, 0);
  const [, list] = server.stdout.trim().split('\n').map((line) => JSON.parse(line));
  assert.equal(list.result.tools.length, 10);
});
