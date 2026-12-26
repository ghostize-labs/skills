/** Drives the built server over real stdio pipes. */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { after, before, describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const read = (path) => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'));
const fixtures = read('../../core/src/fixtures/parity.json');
const pkg = read('../package.json');
const registry = read('../server.json');
const SERVER = fileURLToPath(new URL('../dist/index.js', import.meta.url));

const META = 'io.modelcontextprotocol/';
const MODERN = '2026-07-28';
const LEGACY = ['2025-11-25', '2025-06-18', '2025-03-26'];
const TOOLS = [
  'compare_facts', 'list_protected_facts', 'clean_hidden_characters', 'analyze_writing_rhythm', 'check_citations',
  'lint_ieee_references', 'format_chicago_references', 'convert_cse_references', 'migrate_apa6_to_apa7',
  'calculate_false_positives',
];
const modernMeta = { [`${META}protocolVersion`]: MODERN, [`${META}clientCapabilities`]: {} };

class Client {
  #child = spawn(process.execPath, [SERVER], { stdio: ['pipe', 'pipe', 'pipe'] });
  #buffer = '';
  #waiting = [];
  #nextId = 1;
  stderr = '';
  replies = 0;

  constructor() {
    this.#child.stderr.setEncoding('utf8').on('data', (text) => { this.stderr += text; });
    this.#child.stdout.setEncoding('utf8').on('data', (text) => {
      this.#buffer += text;
      const lines = this.#buffer.split('\n');
      this.#buffer = lines.pop();
      for (const line of lines) {
        this.replies += 1;
        this.#waiting.shift()?.(line);
      }
    });
  }
  write(text) { this.#child.stdin.write(text); }
  /** Sends one raw line and resolves with the next raw reply. */
  raw(line) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`no reply to ${String(line).slice(0, 200)}`)), 10_000);
      this.#waiting.push((reply) => { clearTimeout(timer); resolve(reply); });
      this.write(`${line}\n`);
    });
  }
  async request(method, params = {}) {
    const id = this.#nextId++;
    const reply = JSON.parse(await this.raw(JSON.stringify({ jsonrpc: '2.0', id, method, params })));
    assert.equal(reply.jsonrpc, '2.0');
    assert.equal(reply.id, id);
    return reply;
  }
  modern(method, params = {}) { return this.request(method, { ...params, _meta: modernMeta }); }
  async tool(name, args) { return (await this.modern('tools/call', { name, arguments: args })).result; }
  close() {
    return new Promise((resolve) => {
      this.#child.on('close', resolve);
      this.#child.stdin.end();
    });
  }
}

/** Objects match as subsets, arrays by length and order, numbers within 0.001. */
function matches(actual, expected, path = 'result') {
  if (Array.isArray(expected)) {
    assert.ok(Array.isArray(actual), `${path} is not an array`);
    assert.equal(actual.length, expected.length, `${path}.length`);
    expected.forEach((entry, i) => matches(actual[i], entry, `${path}[${i}]`));
  } else if (typeof expected === 'object' && expected !== null) {
    for (const [key, entry] of Object.entries(expected)) matches(actual?.[key], entry, `${path}.${key}`);
  } else if (typeof expected === 'number') {
    assert.ok(Math.abs(actual - expected) < 0.001, `${path}: ${actual} is not ${expected}`);
  } else {
    assert.equal(actual, expected, path);
  }
}

let client;
before(() => { client = new Client(); });
after(async () => {
  assert.equal(await client.close(), 0, 'exits cleanly when stdin closes');
  assert.equal(client.stderr, '');
});

describe(`protocol ${MODERN}`, () => {
  test('server/discover', async () => {
    const { result } = await client.modern('server/discover');
    assert.equal(result.resultType, 'complete');
    assert.deepEqual(result.supportedVersions, [MODERN]);
    assert.deepEqual(result.capabilities, { tools: {}, resources: {}, prompts: {} });
    assert.equal(result._meta[`${META}serverInfo`].version, pkg.version);
    assert.ok(result.ttlMs >= 0 && result.cacheScope === 'public');
  });

  test('tools/list has the ten read-only tools and is stable', async () => {
    const { result } = await client.modern('tools/list');
    assert.deepEqual(result.tools.map(({ name }) => name), TOOLS);
    assert.equal(result.resultType, 'complete');
    assert.ok(result.ttlMs >= 0 && result.cacheScope === 'public');
    for (const { title, description, inputSchema, outputSchema, annotations } of result.tools) {
      assert.ok(title && description);
      assert.equal(inputSchema.type, 'object');
      assert.equal(outputSchema.type, 'object');
      assert.deepEqual(annotations, {
        title, readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false,
      });
    }
    assert.deepEqual((await client.modern('tools/list')).result, result);
  });

  test('bad metadata is rejected', async () => {
    const versionKey = `${META}protocolVersion`;
    const unsupported = await client.request('tools/list', { _meta: { ...modernMeta, [versionKey]: '2099-01-01' } });
    assert.equal(unsupported.error.code, -32022);
    assert.deepEqual(unsupported.error.data, { supported: [MODERN], requested: '2099-01-01' });
    assert.equal((await client.request('server/discover')).error.code, -32602);
    assert.equal((await client.request('tools/list', { _meta: { [versionKey]: MODERN } })).error.code, -32602);
  });

  test('methods removed from this version are not found', async () => {
    for (const method of ['initialize', 'ping', 'nope', 'toString']) {
      assert.equal((await client.modern(method)).error.code, -32601, method);
    }
  });
});

describe('protocols before 2026-07-28', () => {
  for (const protocolVersion of LEGACY) {
    test(`initialize, tools/list and tools/call on ${protocolVersion}`, async () => {
      const legacy = new Client();
      const { result } = await legacy.request('initialize', {
        protocolVersion, capabilities: {}, clientInfo: { name: 'test', version: '1' },
      });
      assert.equal(result.protocolVersion, protocolVersion);
      assert.equal(result.serverInfo.version, pkg.version);
      legacy.write('{"jsonrpc":"2.0","method":"notifications/initialized"}\n');
      const list = (await legacy.request('tools/list')).result;
      assert.deepEqual(Object.keys(list), ['tools']);
      assert.deepEqual(list.tools.map(({ name }) => name), TOOLS);
      const call = await legacy.request('tools/call', {
        name: 'compare_facts', arguments: { original: 'Dose was 12 mg.', rewritten: 'Dose was 21 mg.' },
      });
      assert.equal(call.result.structuredContent.passed, false);
      assert.deepEqual((await legacy.request('ping')).result, {});
      assert.equal(legacy.replies, 4, 'a notification gets no reply');
      assert.equal(await legacy.close(), 0);
    });
  }

  test('an unknown version falls back to the newest supported one', async () => {
    const { result } = await client.request('initialize', { protocolVersion: '1999-01-01' });
    assert.equal(result.protocolVersion, LEGACY[0]);
  });
});

describe('framing', () => {
  test('malformed messages get JSON-RPC errors and do not stop the server', async () => {
    const code = async (line) => {
      const { id, error } = JSON.parse(await client.raw(line));
      assert.equal(id, null);
      return error.code;
    };
    assert.equal(await code('{oops'), -32700);
    assert.equal(await code('[]'), -32600);
    assert.equal(await code('{"jsonrpc":"2.0","id":null,"method":"ping"}'), -32600);
    assert.equal(await code('{"id":1,"method":"ping"}'), -32600);
    assert.equal(await code(`"${'x'.repeat(5 * 1024 * 1024)}"`), -32600);
    assert.deepEqual((await client.request('ping')).result, {});
  });

  test('raw U+2028 inside a JSON string does not split the message', async () => {
    const result = await client.tool('clean_hidden_characters', { text: 'one\u2028two\u200b' });
    assert.ok(result.structuredContent.cleanedText.startsWith('one'));
    assert.equal(result.structuredContent.countsByFamily['zero-width'], 1);
  });

  test('a multi-byte character split across writes is decoded whole', async () => {
    const line = Buffer.from(`${JSON.stringify({ jsonrpc: '2.0', id: 'split', method: 'tools/call', params: { name: 'clean_hidden_characters', arguments: { text: 'caf\u00e9' } } })}\n`);
    const cut = line.indexOf(0xc3) + 1;
    const pending = client.raw('');
    client.write(line.subarray(0, cut));
    await new Promise((resolve) => { setTimeout(resolve, 50); });
    client.write(line.subarray(cut));
    assert.equal(JSON.parse(await pending).result.structuredContent.cleanedText, 'caf\u00e9');
  });
});

describe('tools/call', () => {
  test('content repeats structuredContent as JSON text', async () => {
    const result = await client.tool('compare_facts', { original: 'Up 5%.', rewritten: 'Up 6%.' });
    assert.deepEqual(JSON.parse(result.content[0].text), result.structuredContent);
  });

  test('40,000 characters pass and 40,001 fail with a fix', async () => {
    const at = await client.tool('clean_hidden_characters', { text: 'a'.repeat(40_000) });
    assert.equal(at.isError, undefined);
    const over = await client.tool('clean_hidden_characters', { text: 'a'.repeat(40_001) });
    assert.equal(over.isError, true);
    assert.match(over.content[0].text, /40,001 characters; the limit is 40,000\. Split by section\./u);
  });

  test('bad arguments are tool errors; unknown tools are protocol errors', async () => {
    assert.equal((await client.tool('compare_facts', { original: 'a' })).isError, true);
    assert.equal((await client.tool('compare_facts', undefined)).isError, true);
    for (const name of ['humanize_text', 'toString', undefined]) {
      assert.equal((await client.modern('tools/call', { name })).error.code, -32602);
    }
  });
});

describe('resources and prompts', () => {
  test('three resources can be read', async () => {
    const { result } = await client.modern('resources/list');
    assert.deepEqual(result.resources.map(({ uri }) => uri), [
      'ghostize://corpus/academic-factlock', 'ghostize://docs/result-contract', 'ghostize://docs/limitations',
    ]);
    for (const { uri, mimeType } of result.resources) {
      const read = (await client.modern('resources/read', { uri })).result;
      assert.equal(read.contents.length, 1);
      assert.equal(read.contents[0].uri, uri);
      assert.equal(read.contents[0].mimeType, mimeType);
      assert.ok(read.contents[0].text.length > 100);
      assert.equal(read.cacheScope, 'public');
      if (mimeType === 'application/json') assert.equal(JSON.parse(read.contents[0].text).length, 30);
    }
    assert.equal((await client.modern('resources/read', { uri: 'ghostize://nope' })).error.code, -32602);
    assert.deepEqual((await client.modern('resources/templates/list')).result.resourceTemplates, []);
  });

  test('two prompts can be rendered', async () => {
    const { result } = await client.modern('prompts/list');
    assert.deepEqual(result.prompts.map(({ name }) => name), ['check_rewrite', 'review_references']);
    const rewrite = await client.modern('prompts/get', { name: 'check_rewrite', arguments: { original: 'AAA', rewritten: 'BBB' } });
    assert.match(rewrite.result.messages[0].content.text, /compare_facts[\s\S]*AAA[\s\S]*BBB/u);
    const review = await client.modern('prompts/get', { name: 'review_references', arguments: { text: 'CCC', style: 'IEEE' } });
    assert.match(review.result.messages[0].content.text, /check_citations[\s\S]*IEEE[\s\S]*CCC/u);
    assert.equal((await client.modern('prompts/get', { name: 'check_rewrite', arguments: { original: 'A' } })).error.code, -32602);
    assert.equal((await client.modern('prompts/get', { name: 'nope' })).error.code, -32602);
  });
});

describe('parity fixtures', () => {
  for (const { id, original, rewritten, expected } of fixtures.factLock) {
    test(`facts: ${id}`, async () => {
      const { keptCount, ...report } = (await client.tool('compare_facts', { original, rewritten })).structuredContent;
      assert.ok(Number.isInteger(keptCount));
      assert.deepEqual(report, expected);
    });
  }
  // Keys are internal, so check what they decide: equal keys, and only those, count as the same fact.
  for (const { text, type, key } of fixtures.factKeys) {
    test(`fact key: ${text}`, async () => {
      for (const other of fixtures.factKeys.filter((entry) => entry.type === type)) {
        const { structuredContent } = await client.tool('compare_facts', { original: text, rewritten: other.text });
        assert.equal(structuredContent.passed, key === other.key, `${text} vs ${other.text}`);
      }
    });
  }
  for (const { id, text, preserveFrench, cleanedText, countsByFamily } of fixtures.hiddenCharacters) {
    test(`hidden: ${id}`, async () => {
      matches((await client.tool('clean_hidden_characters', { text, preserveFrench })).structuredContent, { cleanedText, countsByFamily });
    });
  }
  for (const { id, operation, input, expected } of fixtures.operations) {
    test(`${operation}: ${id}`, async () => {
      matches((await client.tool(operation, input)).structuredContent, expected);
    });
  }
});

test('server.json matches package.json', () => {
  assert.equal(registry.name, pkg.mcpName);
  assert.equal(registry.version, pkg.version);
  assert.equal(registry.packages[0].identifier, pkg.name);
  assert.equal(registry.packages[0].version, pkg.version);
  assert.equal(registry.remotes[0].url, 'https://ghostize.com/mcp');
  assert.ok(registry.description.length <= 100);
  assert.equal(pkg.dependencies, undefined);
});
