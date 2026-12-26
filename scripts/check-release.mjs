#!/usr/bin/env node
/** Fails if versions, names or generated files disagree across the public surfaces. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const text = (name) => readFileSync(path.join(ROOT, name), 'utf8');
const json = (name) => JSON.parse(text(name));
const { version } = json('packages/ghostize-mcp/package.json');

test('one version everywhere', () => {
  const server = json('packages/ghostize-mcp/server.json');
  const gemini = json('gemini-extension.json');
  assert.deepEqual(
    {
      core: json('packages/core/package.json').version,
      cli: json('packages/ghostize-cli/package.json').version,
      server: server.version,
      serverPackage: server.packages[0].version,
      gemini: gemini.version,
      geminiPackage: gemini.mcpServers.ghostize.args.at(-1).split('@').at(-1),
      openai: json('packages/openai-plugin/plugin.json').version,
      mcpLock: json('packages/ghostize-mcp/package-lock.json').version,
      cliLock: json('packages/ghostize-cli/package-lock.json').version,
    },
    Object.fromEntries(['core', 'cli', 'server', 'serverPackage', 'gemini', 'geminiPackage', 'openai', 'mcpLock', 'cliLock'].map((key) => [key, version])),
  );
});

test('packages/core matches its SHA-256 manifest', () => {
  const { files } = json('packages/core/manifest.json');
  const directory = path.join(ROOT, 'packages/core/src');
  const present = readdirSync(directory, { recursive: true }).filter((name) => statSync(path.join(directory, name)).isFile());
  assert.deepEqual(present.sort(), Object.keys(files).sort());
  for (const [name, { sha256 }] of Object.entries(files)) {
    assert.equal(createHash('sha256').update(text(`packages/core/src/${name}`)).digest('hex'), sha256, name);
  }
});

test('Claude and Cursor list the same plugins, and each one is complete', () => {
  const claude = json('.claude-plugin/marketplace.json').plugins;
  const cursor = json('.cursor-plugin/marketplace.json').plugins;
  assert.deepEqual(cursor.map(({ name }) => name), claude.map(({ name }) => name));
  const icon = readFileSync(path.join(ROOT, '.claude-plugin/icon.png'));
  assert.deepEqual([icon.readUInt32BE(16), icon.readUInt32BE(20)], [512, 512]);
  for (const { name, source } of claude) {
    const forClaude = json(`${source}/.claude-plugin/plugin.json`);
    const forCursor = json(`${source}/.cursor-plugin/plugin.json`);
    assert.equal(forClaude.name, name);
    for (const key of ['name', 'version', 'description']) assert.equal(forCursor[key], forClaude[key], `${name} ${key}`);
    assert.ok(readFileSync(path.join(ROOT, source, '.claude-plugin/icon.png')).equals(icon), `${name} icon`);
    assert.match(text(`${source}/README.md`), new RegExp(`^# ${name}\n`, 'u'));
  }
});

test('published packages have no runtime dependencies or install scripts', () => {
  for (const name of ['ghostize-mcp', 'ghostize-cli']) {
    const { dependencies, scripts, license } = json(`packages/${name}/package.json`);
    assert.equal(dependencies, undefined);
    assert.equal(license, 'MIT');
    for (const hook of ['preinstall', 'install', 'postinstall']) assert.equal(scripts[hook], undefined);
    assert.equal(text(`packages/${name}/LICENSE`), text('LICENSE'));
  }
});
