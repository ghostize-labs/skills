#!/usr/bin/env node
/** @ghostize/mcp: local stdio MCP server. No network calls, no telemetry, no runtime dependencies. */
import process from 'node:process';
import { version } from '../package.json';
import { serveStdio } from './stdio';

const [flag] = process.argv.slice(2);
if (flag === undefined) {
  await serveStdio();
} else if (flag === '--version') {
  console.log(version);
} else {
  const help = `@ghostize/mcp ${version}: MCP server over stdio. Runs locally; no network.\n\nUSAGE\n  ghostize-mcp            serve MCP on stdin and stdout\n  ghostize-mcp --version  print the version\n`;
  if (flag === '--help') process.stdout.write(help);
  else {
    process.stderr.write(`Unknown argument: ${flag}\n\n${help}`);
    process.exitCode = 2;
  }
}
