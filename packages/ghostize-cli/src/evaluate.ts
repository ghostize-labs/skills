import { MAX_INPUT_CHARS, OperationInputError, getOperation } from '../../core/src/integrity/operations';
import { type Evaluate, direct } from './engine';
import { CliError } from './io';

/**
 * Up to 40,000 characters, this is the same call the MCP tool makes, so the result is identical.
 * Longer texts go straight to the engine.
 */
export const evaluate: Evaluate = <T extends object>(...[name, input, texts, engine]: Parameters<typeof direct<T>>): T => {
  if (texts.reduce((sum, text) => sum + text.length, 0) > MAX_INPUT_CHARS) return direct(name, input, texts, engine);
  try {
    const operation = getOperation(name);
    if (!operation) throw new Error(`unknown operation ${name}`);
    return operation.run(input) as T; // The tests check that both paths return the same fields.
  } catch (error) {
    if (error instanceof OperationInputError) throw new CliError(2, 'INVALID_INPUT', error.message, 'Correct the input and try again.');
    throw error;
  }
};
