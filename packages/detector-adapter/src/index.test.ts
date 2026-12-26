import assert from "node:assert/strict";
import { test } from "node:test";

import {
  AdapterError,
  copyleaksLogin,
  detect,
  ghostizeHumanize,
  verifyFactLock,
} from "./index.js";
import type { AdapterOptions, FetchImpl, HttpRequest } from "./index.js";

// Every score below is an invented fixture for offline tests. None of them is
// a real detector result.

interface MockReply {
  readonly status?: number;
  readonly body: unknown;
  readonly headers?: Readonly<Record<string, string>>;
}

interface RecordedCall {
  readonly url: string;
  readonly init: HttpRequest;
}

const NOW = new Date("2027-01-01T00:00:00.000Z");
const CHECKED_AT = NOW.toISOString();

function harness(replies: readonly MockReply[]): {
  calls: RecordedCall[];
  delays: number[];
  options: AdapterOptions;
} {
  const calls: RecordedCall[] = [];
  const delays: number[] = [];
  const fetchImpl: FetchImpl = async (url, init) => {
    const reply = replies[calls.length];
    calls.push({ url, init });
    assert.ok(reply, "unexpected extra request");
    const body =
      typeof reply.body === "string" ? reply.body : JSON.stringify(reply.body);
    return {
      status: reply.status ?? 200,
      headers: {
        get: (name) => reply.headers?.[name.toLowerCase()] ?? null,
      },
      text: async () => body,
    };
  };
  return {
    calls,
    delays,
    options: {
      fetchImpl,
      now: () => NOW,
      sleep: async (milliseconds) => {
        delays.push(milliseconds);
      },
    },
  };
}

function callAt(calls: readonly RecordedCall[], index: number): RecordedCall {
  const call = calls[index];
  assert.ok(call, `request ${index} was not sent`);
  return call;
}

function payloadOf(call: RecordedCall): unknown {
  const payload: unknown = JSON.parse(call.init.body);
  return payload;
}

const PANGRAM_BODY = { prediction_short: "Mixed", fraction_ai: 0.25 };

test("normalizes a Pangram response", async () => {
  const { calls, options } = harness([{ body: PANGRAM_BODY }]);
  const result = await detect(
    { provider: "pangram", apiKey: "test-key", text: "Sample" },
    options,
  );
  assert.deepEqual(result, {
    provider: "pangram",
    label: "mixed",
    rawScore: 0.25,
    unit: "fraction_of_text_ai",
    checkedAt: CHECKED_AT,
    raw: PANGRAM_BODY,
  });
  const call = callAt(calls, 0);
  assert.equal(call.init.headers["x-api-key"], "test-key");
  assert.deepEqual(payloadOf(call), { text: "Sample" });
});

test("normalizes a GPTZero response", async () => {
  const body = {
    documents: [
      {
        predicted_class: "human",
        class_probabilities: { human: 0.75, ai: 0.125, mixed: 0.125 },
      },
    ],
  };
  const { calls, options } = harness([{ body }]);
  const result = await detect(
    { provider: "gptzero", apiKey: "test-key", text: "Sample" },
    options,
  );
  assert.deepEqual(result, {
    provider: "gptzero",
    label: "human",
    rawScore: 0.125,
    unit: "probability_ai",
    checkedAt: CHECKED_AT,
    raw: body,
  });
  const call = callAt(calls, 0);
  assert.equal(call.init.headers["x-api-key"], "test-key");
  assert.deepEqual(payloadOf(call), { document: "Sample" });
});

test("normalizes a Copyleaks response", async () => {
  const body = { summary: { human: 0, ai: 1 } };
  const { calls, options } = harness([{ body }]);
  const result = await detect(
    {
      provider: "copyleaks",
      accessToken: "test-token",
      scanId: "scan-1",
      text: "Sample",
    },
    options,
  );
  assert.deepEqual(result, {
    provider: "copyleaks",
    label: "ai",
    rawScore: 1,
    unit: "fraction_of_text_ai",
    checkedAt: CHECKED_AT,
    raw: body,
  });
  const call = callAt(calls, 0);
  assert.match(call.url, /\/writer-detector\/scan-1\/check$/);
  assert.equal(call.init.headers["authorization"], "Bearer test-token");
});

test("normalizes an Originality response", async () => {
  const body = {
    results: {
      ai: {
        classification: { AI: 1, Original: 0 },
        confidence: { AI: 0.625, Original: 0.375 },
      },
    },
  };
  const { calls, options } = harness([{ body }]);
  const result = await detect(
    { provider: "originality", apiKey: "test-key", text: "Sample" },
    options,
  );
  assert.deepEqual(result, {
    provider: "originality",
    label: "ai",
    rawScore: 0.625,
    unit: "confidence_ai",
    checkedAt: CHECKED_AT,
    raw: body,
  });
  assert.equal(callAt(calls, 0).init.headers["x-oai-api-key"], "test-key");
});

test("reports an unmapped provider label as unknown", async () => {
  const { options } = harness([
    { body: { prediction_short: "Something new", fraction_ai: 0.5 } },
  ]);
  const result = await detect(
    { provider: "pangram", apiKey: "test-key", text: "Sample" },
    options,
  );
  assert.equal(result.label, "unknown");
});

test("retries 429 after the Retry-After delay", async () => {
  const { calls, delays, options } = harness([
    { status: 429, body: "slow down", headers: { "retry-after": "2" } },
    { body: PANGRAM_BODY },
  ]);
  const result = await detect(
    { provider: "pangram", apiKey: "test-key", text: "Sample" },
    options,
  );
  assert.equal(result.rawScore, 0.25);
  assert.equal(calls.length, 2);
  assert.deepEqual(delays, [2000]);
});

test("accepts an HTTP date in Retry-After", async () => {
  const retryAt = new Date(NOW.getTime() + 5000).toUTCString();
  const { delays, options } = harness([
    { status: 503, body: "", headers: { "retry-after": retryAt } },
    { body: PANGRAM_BODY },
  ]);
  await detect(
    { provider: "pangram", apiKey: "test-key", text: "Sample" },
    options,
  );
  assert.deepEqual(delays, [5000]);
});

test("backs off exponentially, then reports the last error", async () => {
  const { calls, delays, options } = harness([
    { status: 503, body: "" },
    { status: 503, body: "" },
    { status: 503, body: "still down" },
  ]);
  await assert.rejects(
    detect(
      { provider: "pangram", apiKey: "test-key", text: "Sample" },
      { ...options, maxRetries: 2, baseDelayMs: 100 },
    ),
    (error: unknown) => {
      assert.ok(error instanceof AdapterError);
      assert.equal(error.code, "unavailable");
      assert.equal(error.attempts, 3);
      assert.equal(error.responseBody, "still down");
      return true;
    },
  );
  assert.equal(calls.length, 3);
  assert.deepEqual(delays, [100, 200]);
});

test("fails rather than retry before a long Retry-After ends", async () => {
  const { calls, delays, options } = harness([
    { status: 429, body: "", headers: { "retry-after": "3600" } },
  ]);
  await assert.rejects(
    detect(
      { provider: "pangram", apiKey: "test-key", text: "Sample" },
      options,
    ),
    (error: unknown) => {
      assert.ok(error instanceof AdapterError);
      assert.equal(error.code, "rate_limited");
      assert.equal(error.retryAfterMs, 3_600_000);
      return true;
    },
  );
  assert.equal(calls.length, 1);
  assert.deepEqual(delays, []);
});

for (const [status, code] of [
  [400, "bad_request"],
  [401, "auth"],
  [402, "billing"],
] as const) {
  test(`fails at once on ${status} without exposing the key`, async () => {
    const { calls, delays, options } = harness([{ status, body: "refused" }]);
    await assert.rejects(
      detect(
        { provider: "gptzero", apiKey: "secret-key", text: "Sample" },
        options,
      ),
      (error: unknown) => {
        assert.ok(error instanceof AdapterError);
        assert.equal(error.provider, "gptzero");
        assert.equal(error.status, status);
        assert.equal(error.code, code);
        assert.equal(error.attempts, 1);
        assert.doesNotMatch(error.message, /secret-key/);
        return true;
      },
    );
    assert.equal(calls.length, 1);
    assert.deepEqual(delays, []);
  });
}

test("does not retry a network failure", async () => {
  let attempts = 0;
  await assert.rejects(
    detect(
      { provider: "pangram", apiKey: "test-key", text: "Sample" },
      {
        fetchImpl: async () => {
          attempts += 1;
          throw new TypeError("connection reset");
        },
      },
    ),
    (error: unknown) =>
      error instanceof AdapterError && error.code === "network",
  );
  assert.equal(attempts, 1);
});

test("throws when a score is missing or out of range", async () => {
  for (const body of [
    { prediction_short: "AI" },
    { prediction_short: "AI", fraction_ai: 99 },
    "not json",
  ]) {
    const { options } = harness([{ body }]);
    await assert.rejects(
      detect(
        { provider: "pangram", apiKey: "test-key", text: "Sample" },
        options,
      ),
      (error: unknown) =>
        error instanceof AdapterError && error.code === "invalid_response",
    );
  }
});

test("rejects an empty key or insecure endpoint before any request", async () => {
  const { calls, options } = harness([]);
  for (const overrides of [
    { apiKey: " " },
    { apiKey: "test-key", endpoint: "http://example.com" },
  ]) {
    await assert.rejects(
      detect({ provider: "pangram", text: "Sample", ...overrides }, options),
      (error: unknown) =>
        error instanceof AdapterError && error.code === "configuration",
    );
  }
  assert.equal(calls.length, 0);
});

test("exchanges Copyleaks credentials for a token", async () => {
  const { calls, options } = harness([{ body: { access_token: "token-1" } }]);
  const token = await copyleaksLogin(
    { email: "user@example.com", apiKey: "test-key" },
    options,
  );
  assert.equal(token, "token-1");
  assert.deepEqual(payloadOf(callAt(calls, 0)), {
    email: "user@example.com",
    key: "test-key",
  });
});

test("ghostizeHumanize sends the Fact-Lock header and payload", async () => {
  const body = { humanized_text: "Revenue rose 12% in 2024." };
  const { calls, options } = harness([{ body }]);
  const result = await ghostizeHumanize(
    {
      apiKey: "test-key",
      text: "In 2024, revenue increased by 12%.",
      voiceSamples: ["A sample of my writing."],
    },
    options,
  );
  assert.deepEqual(result, {
    provider: "ghostize",
    text: "Revenue rose 12% in 2024.",
    completedAt: CHECKED_AT,
    raw: body,
  });
  const call = callAt(calls, 0);
  assert.equal(call.url, "https://api.ghostize.com/v1/humanize");
  assert.equal(call.init.method, "POST");
  assert.equal(call.init.headers["authorization"], "Bearer test-key");
  assert.equal(call.init.headers["x-ghostize-fact-lock"], "strict");
  assert.deepEqual(payloadOf(call), {
    text: "In 2024, revenue increased by 12%.",
    fact_lock: true,
    voice_samples: ["A sample of my writing."],
  });
});

test("verifyFactLock accepts reordered facts", () => {
  const report = verifyFactLock(
    'In 2024, revenue rose 12%, a "clear gain" (https://example.com/a).',
    'A "clear gain": revenue rose 12% in 2024. See https://example.com/a.',
  );
  assert.deepEqual(report, { ok: true, missing: [], added: [] });
});

test("verifyFactLock reports changed numbers", () => {
  const report = verifyFactLock(
    "Revenue rose 12% in 2024.",
    "Revenue rose 21% in 2024.",
  );
  assert.deepEqual(report, { ok: false, missing: ["12%"], added: ["21%"] });
});
