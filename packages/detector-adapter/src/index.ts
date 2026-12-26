import { randomUUID } from "node:crypto";

export type DetectorProvider =
  | "pangram"
  | "gptzero"
  | "copyleaks"
  | "originality";

export type Provider = DetectorProvider | "ghostize";

/** `unknown` means the provider sent a label this package does not map. */
export type DetectorLabel =
  | "human"
  | "ai"
  | "mixed"
  | "ai_assisted"
  | "unknown";

/**
 * What `rawScore` measures. Units differ by provider, so scores with different
 * units must not be averaged or ranked against each other.
 */
export type ScoreUnit =
  | "fraction_of_text_ai"
  | "probability_ai"
  | "confidence_ai";

export interface DetectorResponse {
  readonly provider: DetectorProvider;
  readonly label: DetectorLabel;
  /** The provider's own value from 0 to 1, never rescaled or estimated. */
  readonly rawScore: number;
  readonly unit: ScoreUnit;
  /** ISO 8601 time at which the response was received. */
  readonly checkedAt: string;
  /** The complete, unmodified provider response. */
  readonly raw: unknown;
}

export interface HttpRequest {
  readonly method: "POST";
  readonly headers: Record<string, string>;
  readonly body: string;
  readonly redirect: "error";
  readonly signal: AbortSignal;
}

export interface HttpResponse {
  readonly status: number;
  readonly headers: { get(name: string): string | null };
  text(): Promise<string>;
}

/** The part of `fetch` this package uses. The global `fetch` satisfies it. */
export type FetchImpl = (
  url: string,
  init: HttpRequest,
) => Promise<HttpResponse>;

export interface AdapterOptions {
  readonly fetchImpl?: FetchImpl;
  /** Retries after the first attempt, for HTTP 429 and 503 only. Default 3. */
  readonly maxRetries?: number;
  /** First backoff delay; doubles on each retry. Default 500 ms. */
  readonly baseDelayMs?: number;
  /**
   * Longest wait before a retry. If Retry-After asks for more, the call fails
   * instead of retrying too early. Default 30,000 ms.
   */
  readonly maxDelayMs?: number;
  /** Timeout for each attempt. Default 60,000 ms. */
  readonly timeoutMs?: number;
  readonly sleep?: (milliseconds: number) => Promise<void>;
  readonly now?: () => Date;
}

interface BaseRequest {
  readonly text: string;
  /** Overrides the default URL, for example after a provider API change. */
  readonly endpoint?: string;
}

export interface ApiKeyDetectorRequest extends BaseRequest {
  readonly provider: "pangram" | "gptzero" | "originality";
  readonly apiKey: string;
}

export interface CopyleaksDetectorRequest extends BaseRequest {
  readonly provider: "copyleaks";
  /** Short-lived token from `copyleaksLogin`, not the account API key. */
  readonly accessToken: string;
  readonly scanId?: string;
}

export type DetectorRequest = ApiKeyDetectorRequest | CopyleaksDetectorRequest;

export type AdapterErrorCode =
  | "configuration"
  | "bad_request"
  | "auth"
  | "billing"
  | "rate_limited"
  | "unavailable"
  | "http"
  | "timeout"
  | "network"
  | "invalid_response";

export interface AdapterErrorDetails {
  readonly provider: Provider;
  readonly code: AdapterErrorCode;
  readonly status?: number;
  readonly attempts?: number;
  readonly retryAfterMs?: number;
  readonly responseBody?: string;
  readonly cause?: unknown;
}

export class AdapterError extends Error {
  override readonly name = "AdapterError";
  readonly provider: Provider;
  readonly code: AdapterErrorCode;
  readonly status: number | undefined;
  readonly attempts: number;
  readonly retryAfterMs: number | undefined;
  /** Start of the provider's response body, up to 2,000 characters. */
  readonly responseBody: string | undefined;

  constructor(message: string, details: AdapterErrorDetails) {
    super(`${details.provider}: ${message}`, { cause: details.cause });
    this.provider = details.provider;
    this.code = details.code;
    this.status = details.status;
    this.attempts = details.attempts ?? 0;
    this.retryAfterMs = details.retryAfterMs;
    this.responseBody = details.responseBody?.slice(0, 2000);
  }
}

const ENDPOINTS = {
  pangram: "https://text.api.pangram.com/v3",
  gptzero: "https://api.gptzero.me/v2/predict/text",
  copyleaks: "https://api.copyleaks.com/v2/writer-detector",
  copyleaksLogin: "https://id.copyleaks.com/v3/account/login/api",
  originality: "https://api.originality.ai/api/v3/scan",
  ghostize: "https://api.ghostize.com/v1/humanize",
} as const;

// ---------------------------------------------------------------------------
// Transport
// ---------------------------------------------------------------------------

function defaultSleep(milliseconds: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, milliseconds);
  });
}

function currentTime(options: AdapterOptions): Date {
  return options.now ? options.now() : new Date();
}

/** Retry-After is either a number of seconds or an HTTP date. */
function parseRetryAfter(value: string | null, now: Date): number | undefined {
  if (value === null || value.trim() === "") return undefined;
  const trimmed = value.trim();
  if (/^\d+$/.test(trimmed)) return Number(trimmed) * 1000;
  const date = Date.parse(trimmed);
  return Number.isNaN(date) ? undefined : Math.max(0, date - now.getTime());
}

function codeForStatus(status: number): AdapterErrorCode {
  switch (status) {
    case 400:
    case 422:
      return "bad_request";
    case 401:
    case 403:
      return "auth";
    case 402:
      return "billing";
    case 429:
      return "rate_limited";
    case 503:
      return "unavailable";
    default:
      return "http";
  }
}

function requireText(provider: Provider, name: string, value: string): string {
  if (value.trim() === "") {
    throw new AdapterError(`${name} must not be empty`, {
      provider,
      code: "configuration",
    });
  }
  return value;
}

function requireHttps(provider: Provider, endpoint: string): string {
  let protocol: string;
  try {
    protocol = new URL(endpoint).protocol;
  } catch (cause) {
    throw new AdapterError("endpoint is not a valid URL", {
      provider,
      code: "configuration",
      cause,
    });
  }
  if (protocol !== "https:") {
    throw new AdapterError("endpoint must use https", {
      provider,
      code: "configuration",
    });
  }
  return endpoint;
}

async function postJson(
  provider: Provider,
  endpoint: string,
  headers: Record<string, string>,
  payload: Record<string, unknown>,
  options: AdapterOptions,
): Promise<unknown> {
  const url = requireHttps(provider, endpoint);
  const fetchImpl: FetchImpl = options.fetchImpl ?? fetch;
  const sleep = options.sleep ?? defaultSleep;
  const maxRetries = options.maxRetries ?? 3;
  const baseDelayMs = options.baseDelayMs ?? 500;
  const maxDelayMs = options.maxDelayMs ?? 30_000;
  const timeoutMs = options.timeoutMs ?? 60_000;
  const body = JSON.stringify(payload);

  for (let attempt = 1; ; attempt += 1) {
    let status: number;
    let retryAfter: string | null;
    let responseBody: string;
    try {
      const response = await fetchImpl(url, {
        method: "POST",
        headers: {
          accept: "application/json",
          "content-type": "application/json",
          ...headers,
        },
        body,
        redirect: "error",
        signal: AbortSignal.timeout(timeoutMs),
      });
      status = response.status;
      retryAfter = response.headers.get("retry-after");
      responseBody = await response.text();
    } catch (cause) {
      // Not retried: the provider may already have processed and billed it.
      const timedOut =
        cause instanceof Error &&
        (cause.name === "TimeoutError" || cause.name === "AbortError");
      throw new AdapterError(
        timedOut ? `no response within ${timeoutMs} ms` : "request failed",
        {
          provider,
          code: timedOut ? "timeout" : "network",
          attempts: attempt,
          cause,
        },
      );
    }

    if (status >= 200 && status < 300) {
      try {
        const parsed: unknown = JSON.parse(responseBody);
        return parsed;
      } catch (cause) {
        throw new AdapterError("response is not valid JSON", {
          provider,
          code: "invalid_response",
          status,
          attempts: attempt,
          responseBody,
          cause,
        });
      }
    }

    const retryAfterMs = parseRetryAfter(retryAfter, currentTime(options));
    const delayMs =
      retryAfterMs ?? Math.min(maxDelayMs, baseDelayMs * 2 ** (attempt - 1));
    const canRetry =
      (status === 429 || status === 503) &&
      attempt <= maxRetries &&
      delayMs <= maxDelayMs;
    if (!canRetry) {
      throw new AdapterError(`HTTP ${status}`, {
        provider,
        code: codeForStatus(status),
        status,
        attempts: attempt,
        responseBody,
        ...(retryAfterMs === undefined ? {} : { retryAfterMs }),
      });
    }
    await sleep(delayMs);
  }
}

// ---------------------------------------------------------------------------
// Response parsing. A missing or malformed value throws; it is never guessed.
// ---------------------------------------------------------------------------

type JsonRecord = Record<string, unknown>;

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function invalidResponse(provider: Provider, field: string): AdapterError {
  return new AdapterError(`response has no valid "${field}"`, {
    provider,
    code: "invalid_response",
  });
}

function asRecord(
  provider: Provider,
  value: unknown,
  field: string,
): JsonRecord {
  if (!isRecord(value)) throw invalidResponse(provider, field);
  return value;
}

function asUnitScore(
  provider: Provider,
  value: unknown,
  field: string,
): number {
  if (typeof value !== "number" || !(value >= 0 && value <= 1)) {
    throw invalidResponse(provider, field);
  }
  return value;
}

function asString(provider: Provider, value: unknown, field: string): string {
  if (typeof value !== "string" || value === "") {
    throw invalidResponse(provider, field);
  }
  return value;
}

function mapLabel(value: string): DetectorLabel {
  switch (value.trim().toLowerCase().replace(/[\s-]+/g, "_")) {
    case "human":
      return "human";
    case "ai":
      return "ai";
    case "mixed":
      return "mixed";
    case "ai_assisted":
      return "ai_assisted";
    default:
      return "unknown";
  }
}

type ParsedScore = Pick<DetectorResponse, "label" | "rawScore" | "unit">;

function parsePangram(raw: unknown): ParsedScore {
  const root = asRecord("pangram", raw, "response");
  return {
    label: mapLabel(
      asString("pangram", root["prediction_short"], "prediction_short"),
    ),
    rawScore: asUnitScore("pangram", root["fraction_ai"], "fraction_ai"),
    unit: "fraction_of_text_ai",
  };
}

function parseGptZero(raw: unknown): ParsedScore {
  const root = asRecord("gptzero", raw, "response");
  const documents: unknown = root["documents"];
  const first: unknown = Array.isArray(documents) ? documents[0] : undefined;
  const document = asRecord("gptzero", first, "documents[0]");
  const probabilities = asRecord(
    "gptzero",
    document["class_probabilities"],
    "class_probabilities",
  );
  return {
    label: mapLabel(
      asString("gptzero", document["predicted_class"], "predicted_class"),
    ),
    rawScore: asUnitScore(
      "gptzero",
      probabilities["ai"],
      "class_probabilities.ai",
    ),
    unit: "probability_ai",
  };
}

function parseCopyleaks(raw: unknown): ParsedScore {
  const root = asRecord("copyleaks", raw, "response");
  const summary = asRecord("copyleaks", root["summary"], "summary");
  const rawScore = asUnitScore("copyleaks", summary["ai"], "summary.ai");
  // Copyleaks reports the share of text classified as AI and no overall label,
  // so the label only restates whether that share is none, all, or part.
  const label: DetectorLabel =
    rawScore === 0 ? "human" : rawScore === 1 ? "ai" : "mixed";
  return { label, rawScore, unit: "fraction_of_text_ai" };
}

function parseOriginality(raw: unknown): ParsedScore {
  const root = asRecord("originality", raw, "response");
  const results = asRecord("originality", root["results"], "results");
  const ai = asRecord("originality", results["ai"], "results.ai");
  const classification = asRecord(
    "originality",
    ai["classification"],
    "results.ai.classification",
  );
  const confidence = asRecord(
    "originality",
    ai["confidence"],
    "results.ai.confidence",
  );
  const label: DetectorLabel =
    classification["AI"] === 1
      ? "ai"
      : classification["Original"] === 1
        ? "human"
        : "unknown";
  return {
    label,
    rawScore: asUnitScore(
      "originality",
      confidence["AI"],
      "results.ai.confidence.AI",
    ),
    unit: "confidence_ai",
  };
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/** Sends text to one detector and returns its result in a common shape. */
export async function detect(
  request: DetectorRequest,
  options: AdapterOptions = {},
): Promise<DetectorResponse> {
  const { provider } = request;
  const text = requireText(provider, "text", request.text);
  let raw: unknown;
  let parsed: ParsedScore;

  switch (request.provider) {
    case "pangram": {
      const apiKey = requireText(provider, "apiKey", request.apiKey);
      raw = await postJson(
        provider,
        request.endpoint ?? ENDPOINTS.pangram,
        { "x-api-key": apiKey },
        { text },
        options,
      );
      parsed = parsePangram(raw);
      break;
    }
    case "gptzero": {
      const apiKey = requireText(provider, "apiKey", request.apiKey);
      raw = await postJson(
        provider,
        request.endpoint ?? ENDPOINTS.gptzero,
        { "x-api-key": apiKey },
        { document: text },
        options,
      );
      parsed = parseGptZero(raw);
      break;
    }
    case "originality": {
      const apiKey = requireText(provider, "apiKey", request.apiKey);
      raw = await postJson(
        provider,
        request.endpoint ?? ENDPOINTS.originality,
        { "x-oai-api-key": apiKey },
        {
          title: "detector-adapter",
          content: text,
          check_ai: true,
          check_plagiarism: false,
          storeScan: false,
        },
        options,
      );
      parsed = parseOriginality(raw);
      break;
    }
    case "copyleaks": {
      const accessToken = requireText(
        provider,
        "accessToken",
        request.accessToken,
      );
      const scanId = encodeURIComponent(request.scanId ?? randomUUID());
      raw = await postJson(
        provider,
        request.endpoint ?? `${ENDPOINTS.copyleaks}/${scanId}/check`,
        { authorization: `Bearer ${accessToken}` },
        { text },
        options,
      );
      parsed = parseCopyleaks(raw);
      break;
    }
  }

  return {
    provider,
    ...parsed,
    checkedAt: currentTime(options).toISOString(),
    raw,
  };
}

export interface CopyleaksLoginRequest {
  readonly email: string;
  readonly apiKey: string;
  readonly endpoint?: string;
}

/** Exchanges a Copyleaks account email and API key for an access token. */
export async function copyleaksLogin(
  request: CopyleaksLoginRequest,
  options: AdapterOptions = {},
): Promise<string> {
  const raw = await postJson(
    "copyleaks",
    request.endpoint ?? ENDPOINTS.copyleaksLogin,
    {},
    {
      email: requireText("copyleaks", "email", request.email),
      key: requireText("copyleaks", "apiKey", request.apiKey),
    },
    options,
  );
  const root = asRecord("copyleaks", raw, "response");
  return asString("copyleaks", root["access_token"], "access_token");
}

export interface HumanizeRequest {
  readonly text: string;
  readonly apiKey: string;
  /** Samples of the author's own writing, used to match their voice. */
  readonly voiceSamples?: readonly string[];
  readonly endpoint?: string;
}

export interface HumanizeResponse {
  readonly provider: "ghostize";
  readonly text: string;
  readonly completedAt: string;
  readonly raw: unknown;
}

// Keep the request fields, the header name and these response fields in step
// with the published /v1/humanize reference. An unrecognized shape throws.
const HUMANIZE_TEXT_FIELDS = ["humanized_text", "output_text", "output"];

/** Rewrites text with the Ghostize API, with Fact-Lock always requested. */
export async function ghostizeHumanize(
  request: HumanizeRequest,
  options: AdapterOptions = {},
): Promise<HumanizeResponse> {
  const text = requireText("ghostize", "text", request.text);
  const apiKey = requireText("ghostize", "apiKey", request.apiKey);
  const raw = await postJson(
    "ghostize",
    request.endpoint ?? ENDPOINTS.ghostize,
    {
      authorization: `Bearer ${apiKey}`,
      "x-ghostize-fact-lock": "strict",
    },
    {
      text,
      fact_lock: true,
      ...(request.voiceSamples === undefined
        ? {}
        : { voice_samples: request.voiceSamples }),
    },
    options,
  );
  const root = asRecord("ghostize", raw, "response");
  const field = HUMANIZE_TEXT_FIELDS.find(
    (name) => typeof root[name] === "string",
  );
  return {
    provider: "ghostize",
    text: asString(
      "ghostize",
      field === undefined ? undefined : root[field],
      HUMANIZE_TEXT_FIELDS.join(" | "),
    ),
    completedAt: currentTime(options).toISOString(),
    raw,
  };
}

// ---------------------------------------------------------------------------
// Local fact check
// ---------------------------------------------------------------------------

export interface FactLockReport {
  readonly ok: boolean;
  /** Facts in the source that the candidate lacks. */
  readonly missing: readonly string[];
  /** Facts in the candidate that the source lacks. */
  readonly added: readonly string[];
}

function extractFacts(text: string): string[] {
  const facts: string[] = [];
  const withoutLinks = text.replace(
    /https?:\/\/[^\s<>"\u201d]+|\b10\.\d{4,9}\/[^\s<>"\u201d]+/g,
    (match) => {
      const link = match.replace(/[.,;:!?)\]]+$/, "");
      facts.push(link);
      return ` ${match.slice(link.length)}`;
    },
  );
  for (const match of withoutLinks.matchAll(
    /"([^"\n]+)"|\u201c([^\u201d\n]+)\u201d/g,
  )) {
    const quote = match[1] ?? match[2] ?? "";
    facts.push(`"${quote.trim().replace(/[.,]$/, "")}"`);
  }
  for (const match of withoutLinks.matchAll(
    /(?:(?<!\w)[-\u2212])?\d+(?:[.,:/]\d+)*%?/g,
  )) {
    facts.push(match[0].replace("\u2212", "-"));
  }
  return facts;
}

function subtractFacts(
  from: readonly string[],
  remove: readonly string[],
): string[] {
  const remaining = new Map<string, number>();
  for (const fact of remove) {
    remaining.set(fact, (remaining.get(fact) ?? 0) + 1);
  }
  return from.filter((fact) => {
    const count = remaining.get(fact) ?? 0;
    if (count > 0) remaining.set(fact, count - 1);
    return count === 0;
  });
}

/**
 * Compares numbers, URLs, DOIs and quotations in two texts, locally. It does
 * not check names, claims or meaning, so `ok` does not prove equivalence.
 */
export function verifyFactLock(
  source: string,
  candidate: string,
): FactLockReport {
  const sourceFacts = extractFacts(source);
  const candidateFacts = extractFacts(candidate);
  const missing = subtractFacts(sourceFacts, candidateFacts);
  const added = subtractFacts(candidateFacts, sourceFacts);
  return { ok: missing.length === 0 && added.length === 0, missing, added };
}
