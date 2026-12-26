/** How a command reaches an engine that has a matching MCP tool. */
import { CliError } from './io';

/** `engine` must return the same fields as the operation called `name`. */
export type Evaluate = <T extends object>(
  name: string,
  input: Readonly<Record<string, unknown>>,
  texts: readonly string[],
  engine: () => T,
) => T;

/** Some engine patterns take quadratic time on runs like these, which ordinary text does not contain. */
const EXTREME_RUN = /\s{301}|[\p{L}-]{301}|[.!?,]{301}/u;

/** Calls the engine itself, without the 40,000-character cap of an MCP call. */
export const direct: Evaluate = (_name, _input, texts, engine) => {
  if (texts.some((text) => EXTREME_RUN.test(text))) {
    throw new CliError(2, 'EXTREME_RUN', 'The input has more than 300 letters, spaces or punctuation marks in a row.', 'Remove encoded data, filler or divider lines and try again.');
  }
  return engine();
};
