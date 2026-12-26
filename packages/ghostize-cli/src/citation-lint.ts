/** Stand-alone build of `cite` and `apa7` for the citation-lint skill. Needs Node.js 20 or later. */
import { version } from '../package.json';
import { apa7, cite } from './citation-commands';
import { direct } from './engine';
import { main } from './run';

await main({
  name: 'citation_lint.mjs',
  version,
  about: 'check citations and reference lists. Runs locally.',
  commands: [cite(direct), apa7],
});
