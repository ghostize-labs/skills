/** Newline-delimited JSON-RPC over stdio. stdout carries protocol messages only. */
import process from 'node:process';
import { catalog } from './catalog';
import { type Obj, dispatch, errorReply } from './dispatch';

/** Room for 40,000 fully escaped characters many times over, but still bounded. */
const MAX_LINE_BYTES = 4 * 1024 * 1024;

function answer(line: string): Obj | undefined {
  let message: unknown;
  try {
    message = JSON.parse(line);
  } catch {
    return errorReply(null, -32700, 'Parse error');
  }
  return dispatch(message, catalog);
}

/** Serves until stdin closes. */
export async function serveStdio(): Promise<void> {
  const send = (reply: Obj | undefined): void => {
    if (reply) process.stdout.write(`${JSON.stringify(reply)}\n`);
  };
  process.stdout.on('error', () => process.exit(0)); // The client has gone away.

  let parts: Buffer[] = [];
  let size = 0;
  const add = (chunk: Buffer): void => {
    size += chunk.length;
    if (size <= MAX_LINE_BYTES) parts.push(chunk);
    else parts = [];
  };
  const flush = (): void => {
    const line = Buffer.concat(parts).toString('utf8').trim();
    if (size > MAX_LINE_BYTES) send(errorReply(null, -32600, `Message exceeds ${MAX_LINE_BYTES} bytes`));
    else if (line !== '') send(answer(line));
    parts = [];
    size = 0;
  };

  // node:readline also splits on U+2028 and U+2029, which are legal inside JSON strings.
  for await (const data of process.stdin) {
    const chunk = Buffer.isBuffer(data) ? data : Buffer.from(String(data));
    let start = 0;
    for (let end = chunk.indexOf(10); end !== -1; end = chunk.indexOf(10, start)) {
      add(chunk.subarray(start, end));
      flush();
      start = end + 1;
    }
    add(chunk.subarray(start));
  }
  flush();
}
