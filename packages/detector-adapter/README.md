# @ghostize/detector-adapter

One typed interface to the Pangram, GPTZero, Copyleaks, and Originality.ai detection APIs, using your own keys. It runs on Node 20 or later and has no runtime dependencies.

Requests go from your machine straight to the provider you choose. Text goes to Ghostize only if you call `ghostizeHumanize`.

## Install

The package is not on npm yet. Build it from this repository:

```bash
cd packages/detector-adapter
npm ci && npm run build
npm pack
```

Then install the generated `.tgz` file in your project with `npm install /path/to/file.tgz`. The imports below work after that.

## Detect

```ts
import { detect } from "@ghostize/detector-adapter";

const result = await detect({
  provider: "gptzero", // or "pangram", "originality"
  apiKey: process.env.GPTZERO_API_KEY ?? "",
  text: "The text to check",
});

console.log(result.label, result.rawScore, result.unit);
```

Copyleaks uses a short-lived token instead of an API key:

```ts
import { copyleaksLogin, detect } from "@ghostize/detector-adapter";

const accessToken = await copyleaksLogin({
  email: process.env.COPYLEAKS_EMAIL ?? "",
  apiKey: process.env.COPYLEAKS_API_KEY ?? "",
});
const result = await detect({ provider: "copyleaks", accessToken, text });
```

Keep keys on a server. Do not put them in browser code.

## Result

| Field | Meaning |
| --- | --- |
| `provider` | The detector that was called |
| `label` | `human`, `ai`, `mixed`, `ai_assisted`, or `unknown` |
| `rawScore` | The provider's own value, from 0 to 1 |
| `unit` | What that value measures |
| `checkedAt` | When the response arrived |
| `raw` | The complete provider response |

**Do not average scores across providers.** They measure different things:

| Provider | `unit` | Meaning |
| --- | --- | --- |
| Pangram, Copyleaks | `fraction_of_text_ai` | Share of the text classified as AI |
| GPTZero | `probability_ai` | Probability of the "AI" class |
| Originality.ai | `confidence_ai` | Confidence that the text is AI |

If a score is missing or malformed, the call throws an error. The package never estimates one.

## Detect, humanize, verify

> `ghostizeHumanize` calls the Ghostize rewrite API, which is in private beta and not publicly live. Until it launches, step 2 fails; use your own edited text instead. Steps 1 and 3 do not depend on it.

This pipeline runs a detector, rewrites the text, and then performs the `verify_fact_lock` step locally:

```ts
import {
  detect,
  ghostizeHumanize,
  verifyFactLock,
} from "@ghostize/detector-adapter";

// 1. detect
const before = await detect({
  provider: "pangram",
  apiKey: process.env.PANGRAM_API_KEY ?? "",
  text: draft,
});

// 2. humanize
const rewrite = await ghostizeHumanize({
  apiKey: process.env.GHOSTIZE_API_KEY ?? "",
  text: draft,
});

// 3. verify_fact_lock
const facts = verifyFactLock(draft, rewrite.text);
if (!facts.ok) {
  console.error("Review these facts:", facts.missing, facts.added);
}
```

`verifyFactLock` compares numbers, URLs, DOIs, and quotations. It does not check names, claims, or meaning, so read the rewrite before you use it.

The check matters because rewriting can change facts. One study of 11 commercial humanizers found that they altered verifiable facts in 35% to 65% of humanized documents ([arXiv:2611.00359](https://arxiv.org/abs/2611.00359)).

A rewrite is not guaranteed to change a detector's result. Another study found that Pangram 4 caught 98.83% of text across 13 commercial humanizers ([arXiv:2607.27183](https://arxiv.org/abs/2607.27183)). Follow your school's, publisher's, or employer's rules on AI use and disclosure.

## Errors and retries

Every request failure is an `AdapterError` with a `code`, `provider`, `status`, `attempts`, and the start of the response body.

| Response | Behavior |
| --- | --- |
| 429, 503 | Retried up to 3 times. Uses `Retry-After` if present, otherwise exponential backoff |
| 400, 401, 402, and other errors | Fails at once |
| Timeout or network failure | Fails at once, because the provider may already have billed the request |

If `Retry-After` is longer than `maxDelayMs` (30 seconds by default), the call fails and the error includes `retryAfterMs`.

You can change `maxRetries`, `baseDelayMs`, `maxDelayMs`, and `timeoutMs` in the second argument.

## Test without a network

Pass your own `fetchImpl`, `sleep`, and `now` in the second argument. This package's test suite does the same, so it needs no keys:

```bash
npm install
npm test
```

The suite checks request and response handling against mock data, not live APIs. Providers can change their APIs, so make one live call per provider before you rely on it. If a URL changes, set `endpoint` on the request.

## More

See the [AI detection API guide](https://ghostize.com/developers/ai-detection-api).

## License

MIT
