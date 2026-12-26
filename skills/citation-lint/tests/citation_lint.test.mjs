import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const SCRIPT = fileURLToPath(new URL('../scripts/citation_lint.mjs', import.meta.url));
const run = (args, input = '') => spawnSync(process.execPath, [SCRIPT, ...args], { input, encoding: 'utf8' });
const LIST = '\n\nReferences\nSmith, J. (2015). Memory. Journal A.\nLee, A. (2016). Rest. Journal B.\n';

test('reports missing and uncited sources', () => {
  const { status, stdout } = run(['cite', '--json'], `One (Smith, 2015). Two (Brown, 2019).${LIST}`);
  assert.equal(status, 1);
  assert.deepEqual(JSON.parse(stdout).result, {
    missingReference: ['(Brown, 2019)'], neverCited: ['Lee, A. (2016). Rest. Journal B.'], yearMismatch: [],
  });
});

test('a consistent document passes', () => {
  assert.equal(run(['cite'], `One (Smith, 2015). Two (Lee, 2016).${LIST}`).status, 0);
});

test('migrates APA 6 references', () => {
  const { status, stdout } = run(['apa7'], 'Smith, J. (2015). A title. New York, NY: Norton. doi:10.1000/xyz123');
  assert.equal(status, 0);
  assert.equal(stdout, 'Smith, J. (2015). A title. Norton. https://doi.org/10.1000/xyz123');
});

test('help names this script, and bad input exits 2', () => {
  assert.match(run(['cite', '--help']).stdout, /citation_lint\.mjs cite/u);
  assert.equal(run(['cite', 'missing.md']).status, 2);
  assert.equal(run(['scrub']).status, 2);
});
