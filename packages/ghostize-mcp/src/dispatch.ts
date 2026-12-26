/**
 * JSON-RPC dispatcher for a stateless MCP server on stdio.
 * A request with modern `_meta` is served as 2026-07-28. Anything else gets
 * `initialize` semantics for the older protocol versions.
 */
export const MODERN = '2026-07-28';
export const LEGACY: readonly string[] = ['2025-11-25', '2025-06-18', '2025-03-26'];

const META = 'io.modelcontextprotocol/';
const VERSION_KEY = `${META}protocolVersion`;
const CAPABILITIES_KEY = `${META}clientCapabilities`;
const CALLS: ReadonlySet<string> = new Set(['tools/call', 'resources/read', 'prompts/get']);
const CAPABILITIES = { tools: {}, resources: {}, prompts: {} };
const CACHE = { ttlMs: 3_600_000, cacheScope: 'public' };

export type Obj = Record<string, unknown>;

export interface Catalog {
  readonly serverInfo: { readonly name: string; readonly title: string; readonly version: string };
  readonly instructions: string;
  /** Methods answered from static data, such as tools/list. */
  readonly lists: Readonly<Record<string, Obj>>;
  /** tools/call, resources/read and prompts/get. Throws RpcError for an unknown name. */
  readonly call: (method: string, params: Obj) => Obj;
}

export class RpcError extends Error {
  constructor(readonly code: number, message: string, readonly data?: Obj) {
    super(message);
  }
}

export const isObj = (value: unknown): value is Obj =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

export function errorReply(id: string | number | null, code: number, message: string, data?: Obj): Obj {
  return { jsonrpc: '2.0', id, error: { code, message, ...(data ? { data } : {}) } };
}

/** Returns the response, or undefined when the message must not be answered. */
export function dispatch(message: unknown, catalog: Catalog): Obj | undefined {
  if (!isObj(message) || message['jsonrpc'] !== '2.0') return errorReply(null, -32600, 'Invalid Request');
  const { id, method } = message;
  if (typeof method !== 'string') {
    // This server sends no requests, so a stray response has nothing to match.
    return 'result' in message || 'error' in message ? undefined : errorReply(null, -32600, 'Invalid Request');
  }
  if (id === undefined) return undefined;
  if (typeof id !== 'string' && typeof id !== 'number') return errorReply(null, -32600, 'Invalid Request');

  const params = isObj(message['params']) ? message['params'] : {};
  const meta = isObj(params['_meta']) ? params['_meta'] : {};
  const modern = VERSION_KEY in meta || method === 'server/discover';
  try {
    if (modern) checkModern(meta);
    return { jsonrpc: '2.0', id, result: run(method, params, modern, catalog) };
  } catch (error) {
    if (error instanceof RpcError) return errorReply(id, error.code, error.message, error.data);
    return errorReply(id, -32603, 'Internal error');
  }
}

function checkModern(meta: Obj): void {
  const requested = meta[VERSION_KEY];
  if (typeof requested !== 'string') throw new RpcError(-32602, `Missing _meta["${VERSION_KEY}"]`);
  if (requested !== MODERN) {
    throw new RpcError(-32022, 'Unsupported protocol version', { supported: [MODERN], requested });
  }
  if (!isObj(meta[CAPABILITIES_KEY])) throw new RpcError(-32602, `Missing _meta["${CAPABILITIES_KEY}"]`);
}

function run(method: string, params: Obj, modern: boolean, catalog: Catalog): Obj {
  const wrap = (result: Obj, cached: boolean): Obj =>
    modern ? { resultType: 'complete', ...result, ...(cached ? CACHE : {}) } : result;

  if (method === 'server/discover') {
    return wrap(
      {
        supportedVersions: [MODERN],
        capabilities: CAPABILITIES,
        instructions: catalog.instructions,
        _meta: { [`${META}serverInfo`]: catalog.serverInfo },
      },
      true,
    );
  }
  if (!modern && method === 'initialize') {
    const asked = params['protocolVersion'];
    return {
      protocolVersion: typeof asked === 'string' && LEGACY.includes(asked) ? asked : LEGACY[0],
      capabilities: CAPABILITIES,
      serverInfo: catalog.serverInfo,
      instructions: catalog.instructions,
    };
  }
  if (!modern && method === 'ping') return {};
  if (Object.hasOwn(catalog.lists, method)) return wrap(catalog.lists[method] ?? {}, true);
  if (CALLS.has(method)) return wrap(catalog.call(method, params), method === 'resources/read');
  throw new RpcError(-32601, `Method not found: ${method.slice(0, 80)}`);
}
