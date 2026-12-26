/** File and stdin access. Every failure becomes a CliError with a code and a fix. */
import { randomUUID } from 'node:crypto';
import { constants, createReadStream } from 'node:fs';
import { access, open, realpath, rename, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';

export const MAX_INPUT_BYTES = 2 * 1024 * 1024;

/** Exit 2 means the command or input is wrong; exit 3 means the tool could not do its job. */
export class CliError extends Error {
  constructor(readonly exitCode: 2 | 3, readonly code: string, message: string, readonly hint: string) {
    super(message);
  }
}

const errorCode = (error: unknown): string =>
  error instanceof Error && 'code' in error ? String(error.code) : 'unknown error';

async function readCapped(stream: AsyncIterable<unknown>, label: string): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const data of stream) {
    const chunk = Buffer.isBuffer(data) ? data : Buffer.from(String(data));
    size += chunk.length;
    if (size > MAX_INPUT_BYTES) throw new CliError(2, 'INPUT_TOO_LARGE', `${label} is larger than 2 MB.`, 'Split the text by section.');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

async function readFileCapped(file: string): Promise<Buffer> {
  try {
    if ((await stat(file)).isDirectory()) {
      throw new CliError(2, 'NOT_A_FILE', `${file} is a directory.`, 'Pass one file at a time.');
    }
    return await readCapped(createReadStream(file), file);
  } catch (error) {
    if (error instanceof CliError) throw error;
    const code = errorCode(error);
    if (code === 'ENOENT') throw new CliError(2, 'FILE_NOT_FOUND', `${file} does not exist.`, 'Check the path.');
    throw new CliError(2, 'UNREADABLE_FILE', `Cannot read ${file} (${code}).`, 'Check the path and its permissions.');
  }
}

export interface ReadOptions {
  /** Return a leading byte order mark as text instead of dropping it. */
  readonly keepBom?: boolean;
  readonly allowEmpty?: boolean;
}

/** Reads the inputs of one command. stdin can be used once. */
export class Inputs {
  #stdinUsed = false;

  constructor(private readonly usage: string) {}

  async read(file: string, { keepBom = false, allowEmpty = false }: ReadOptions = {}): Promise<string> {
    const label = file === '-' ? 'stdin' : file;
    const bytes = file === '-' ? await this.#readStdin() : await readFileCapped(file);
    let text: string;
    try {
      text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: keepBom }).decode(bytes);
    } catch {
      throw new CliError(2, 'INVALID_UTF8', `${label} is not valid UTF-8.`, 'Convert the file to UTF-8 first.');
    }
    if (text === '' && !allowEmpty) {
      throw new CliError(2, 'EMPTY_INPUT', `${label} is empty.`, 'Check that the previous command or path produced text.');
    }
    return text;
  }

  #readStdin(): Promise<Buffer> {
    if (this.#stdinUsed) throw new CliError(2, 'STDIN_USED_TWICE', 'Only one input can be "-".', 'Pass a file for the other input.');
    this.#stdinUsed = true;
    if (process.stdin.isTTY) {
      throw new CliError(2, 'STDIN_IS_TERMINAL', 'No input: pass a file or pipe text to stdin.', `Usage:\n${this.usage}`);
    }
    return readCapped(process.stdin, 'stdin');
  }
}

/** Replaces a file through a temporary file in the same directory, keeping its mode and following symlinks. */
export async function replaceFile(file: string, text: string): Promise<void> {
  let temporary: string | undefined;
  try {
    const target = await realpath(file);
    await access(target, constants.W_OK);
    const { mode } = await stat(target);
    temporary = path.join(path.dirname(target), `.${path.basename(target)}.${randomUUID()}.tmp`);
    const handle = await open(temporary, 'wx', 0o600);
    try {
      await handle.writeFile(text, 'utf8');
      await handle.chmod(mode & 0o7777);
      await handle.sync();
    } finally {
      await handle.close();
    }
    await rename(temporary, target);
  } catch (error) {
    if (temporary !== undefined) await rm(temporary, { force: true });
    throw new CliError(3, 'WRITE_FAILED', `Cannot write ${file} (${errorCode(error)}).`, 'The file was not changed. Check its permissions.');
  }
}
