/** Argument parsing, the ghostize.result/v1 envelope, and exit codes. */
import process from 'node:process';
import { type ParseArgsConfig, parseArgs } from 'node:util';
import { CliError, Inputs } from './io';

export interface Finding {
  readonly code: string;
  readonly severity: 'error' | 'warning';
  readonly message: string;
  readonly line?: number;
  readonly column?: number;
  readonly before?: string;
  readonly after?: string;
  readonly reference?: string;
}

export interface Outcome {
  readonly exitCode: 0 | 1;
  readonly summary: string;
  readonly findings: readonly Finding[];
  readonly result: Readonly<Record<string, unknown>>;
  /** What stdout gets without --json. */
  readonly text: string;
  /** True when `text` describes a check, so --quiet can drop it. */
  readonly isReport: boolean;
  /** Diagnostics for stderr. */
  readonly notes?: readonly string[];
}

export type Values = Readonly<Record<string, string | boolean | undefined>>;

export interface Command {
  readonly name: string;
  readonly about: string;
  /** Uses `ghostize` as the program name; it is replaced when another program embeds the command. */
  readonly usage: string;
  readonly details: string;
  readonly options: Readonly<Record<string, { readonly type: 'string' | 'boolean' }>>;
  readonly acceptsFile: boolean;
  /** Returns undefined when the command has already written its own output. */
  readonly run: (values: Values, file: string, inputs: Inputs) => Promise<Outcome | undefined>;
}

export interface Program {
  readonly name: string;
  readonly version: string;
  readonly about: string;
  readonly commands: readonly Command[];
}

const GLOBAL_OPTIONS = {
  json: { type: 'boolean' },
  quiet: { type: 'boolean' },
  help: { type: 'boolean', short: 'h' },
  version: { type: 'boolean' },
} as const;

export const usageError = (message: string, hint: string): CliError => new CliError(2, 'USAGE', message, hint);

/** Reads an option that must be one of a fixed set. */
export function choice<T extends string>(values: Values, name: string, allowed: readonly T[]): T | undefined {
  const value = values[name];
  if (value === undefined) return undefined;
  const match = allowed.find((entry) => entry === value);
  if (match === undefined) throw usageError(`--${name} must be one of: ${allowed.join(', ')}.`, `Example: --${name} ${allowed[0] ?? ''}`);
  return match;
}

export const plural = (count: number, noun: string): string => `${count} ${noun}${count === 1 ? '' : 's'}`;

/** Checks --check and --write, which `scrub` and `apa7` share. */
export function editMode(values: Values, file: string): 'print' | 'check' | 'write' {
  if (values['check'] && values['write']) throw usageError('--check and --write cannot be combined.', 'Use one of them.');
  if (values['write'] && file === '-') throw usageError('--write needs a file, not stdin.', 'Pass a file path.');
  if (values['check']) return 'check';
  return values['write'] ? 'write' : 'print';
}

function programHelp({ name, version, about, commands }: Program): string {
  const width = Math.max(...commands.map((command) => command.name.length));
  return `${name} ${version}: ${about}

USAGE
  ${name} <command> [options]

COMMANDS
${commands.map((command) => `  ${command.name.padEnd(width)}  ${command.about}`).join('\n')}

GLOBAL OPTIONS
  --json     print one ghostize.result/v1 object on stdout, errors included
  --quiet    print no report for a check; use the exit code
  --version  print the version
  --help     print help; also works after a command

EXIT CODES
  0 nothing to fix   1 findings to review   2 bad command or input   3 internal error

FILE may be - for stdin. Input must be UTF-8, up to 2 MB.
`;
}

const commandHelp = (program: Program, { about, usage, details }: Command): string =>
  `${about}. Runs locally. No network.\n\nUSAGE\n${usage}\n\n${details}\n`.replaceAll(/\bghostize (?=[a-z])/gu, `${program.name} `);

function parse(command: Command, args: readonly string[]): { readonly values: Values; readonly positionals: readonly string[] } {
  const options: NonNullable<ParseArgsConfig['options']> = { ...GLOBAL_OPTIONS, ...command.options };
  try {
    const { values, positionals } = parseArgs({ args: [...args], options, allowPositionals: true, strict: true });
    return { values: values as Values, positionals };
  } catch (error) {
    const message = error instanceof Error ? (error.message.split(/\. |\n/u)[0] ?? '') : String(error);
    throw usageError(`${message.replace(/\.$/u, '')}.`, `Run: ghostize ${command.name} --help`);
  }
}

interface Reply {
  readonly exitCode: 0 | 1 | 2 | 3;
  readonly stdout: string;
  readonly stderr: string;
}

async function execute(program: Program, argv: readonly string[], json: boolean): Promise<Reply> {
  const at = argv.findIndex((arg) => !arg.startsWith('-') || arg === '--');
  const command = program.commands.find(({ name }) => name === argv[at]);
  const envelope = (tool: string, exitCode: Reply['exitCode'], body: object): string =>
    `${JSON.stringify({ schema: 'ghostize.result/v1', tool, version: program.version, ok: exitCode === 0, exitCode, ...body }, null, 2)}\n`;
  const print = (stdout: string): Reply => ({ exitCode: 0, stdout, stderr: '' });

  try {
    if (!command) {
      if (at === -1 && (argv.includes('--help') || argv.includes('-h'))) return print(programHelp(program));
      if (at === -1 && argv.includes('--version')) return print(`${program.version}\n`);
      const names = program.commands.map(({ name }) => name).join(', ');
      if (at !== -1) throw usageError(`Unknown command: ${argv[at] ?? ''}.`, `Commands: ${names}.`);
      throw usageError('A command is required.', `Commands: ${names}. Run: ghostize --help`);
    }
    const { values, positionals } = parse(command, argv.filter((_, i) => i !== at));
    if (values['help']) return print(commandHelp(program, command));
    if (values['version']) return print(`${program.version}\n`);
    if (positionals.length > (command.acceptsFile ? 1 : 0)) {
      throw usageError(
        `Unexpected argument: ${positionals.at(-1) ?? ''}.`,
        command.acceptsFile ? 'Pass one file at a time.' : `Run: ghostize ${command.name} --help`,
      );
    }
    const outcome = await command.run(values, positionals[0] ?? '-', new Inputs(command.usage));
    if (!outcome) return print('');
    const { exitCode, summary, findings, result, text, isReport, notes = [] } = outcome;
    if (json) return { exitCode, stdout: envelope(command.name, exitCode, { summary, findings, result, error: null }), stderr: '' };
    const quiet = values['quiet'] === true;
    return {
      exitCode,
      stdout: quiet && isReport ? '' : text,
      stderr: quiet ? '' : notes.map((note) => `${note}\n`).join(''),
    };
  } catch (error) {
    const known = error instanceof CliError
      ? error
      : new CliError(3, 'INTERNAL_ERROR', `Unexpected failure: ${error instanceof Error ? error.message : String(error)}`, 'Report this at https://github.com/ghostize-labs/skills/issues without confidential text.');
    const { exitCode, code, message } = known;
    const hint = known.hint.replaceAll(/\bghostize (?=[a-z-])/gu, `${program.name} `);
    if (json) {
      const body = { summary: message, findings: [], result: null, error: { code, message, hint } };
      return { exitCode, stdout: envelope(command?.name ?? 'ghostize', exitCode, body), stderr: '' };
    }
    return { exitCode, stdout: '', stderr: `${command?.name ?? program.name}: ${message}\n${hint}\n` };
  }
}

export async function main(program: Program): Promise<void> {
  // `ghostize … | head` closes the pipe early; that is not a failure.
  process.stdout.on('error', () => process.exit());
  const argv = process.argv.slice(2);
  const end = argv.indexOf('--');
  const { exitCode, stdout, stderr } = await execute(program, argv, (end === -1 ? argv : argv.slice(0, end)).includes('--json'));
  // Setting exitCode instead of calling exit() lets large output drain into a pipe.
  process.exitCode = exitCode;
  if (stdout !== '') process.stdout.write(stdout);
  if (stderr !== '') process.stderr.write(stderr);
}
