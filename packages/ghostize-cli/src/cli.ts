#!/usr/bin/env node
/** ghostize: local text-integrity checks. No network calls, no telemetry, no runtime dependencies. */
import { version } from '../package.json';
import { serveStdio } from '../../ghostize-mcp/src/stdio';
import { apa7, cite } from './citation-commands';
import { doctor } from './doctor';
import { evaluate } from './evaluate';
import { type Command, main, usageError } from './run';
import { factLock, rhythm, scrub } from './text-commands';

const mcp: Command = {
  name: 'mcp',
  about: 'Run the local MCP server on stdin and stdout',
  usage: '  ghostize mcp',
  details: `Serves 10 read-only tools, 3 resources and 2 prompts until stdin closes.

EXAMPLE
  claude mcp add --transport stdio ghostize -- npx -y ghostize@${version} mcp`,
  options: {},
  acceptsFile: false,
  run: async (values) => {
    if (values['json'] || values['quiet']) throw usageError('mcp takes no options.', 'Run: ghostize mcp');
    await serveStdio();
    return undefined;
  },
};

await main({
  name: 'ghostize',
  version,
  about: 'check facts, hidden characters and citations in text. Runs locally.',
  commands: [scrub, factLock, rhythm, cite(evaluate), apa7, mcp, doctor(version)],
});
