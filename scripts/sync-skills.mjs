#!/usr/bin/env node
/**
 * skills/ is canonical. This script generates the copies:
 *   - the scripts bundled inside detector-readiness-audit, so it works alone
 *   - plugins/<name>/skills/<name>, for the Claude and Cursor marketplaces
 *
 *   node scripts/sync-skills.mjs           write the copies
 *   node scripts/sync-skills.mjs --check   write nothing; exit 1 on drift
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const at = (...parts) => path.join(ROOT, ...parts);
const check = process.argv.includes('--check');
const drift = [];

const filesIn = (directory) =>
  existsSync(directory)
    ? readdirSync(directory, { recursive: true })
        .filter((name) => !/(?:^|\/)(?:__pycache__|\.DS_Store)(?:\/|$)/u.test(name) && statSync(path.join(directory, name)).isFile())
        .sort()
    : [];

function copyFile(from, to) {
  const wanted = readFileSync(from);
  if (existsSync(to) && readFileSync(to).equals(wanted)) return;
  drift.push(`differs: ${path.relative(ROOT, to)}`);
  if (check) return;
  mkdirSync(path.dirname(to), { recursive: true });
  writeFileSync(to, wanted, { mode: statSync(from).mode });
}

function mirror(from, to) {
  const wanted = filesIn(from);
  for (const name of wanted) copyFile(path.join(from, name), path.join(to, name));
  for (const name of filesIn(to).filter((entry) => !wanted.includes(entry))) {
    drift.push(`extra: ${path.relative(ROOT, path.join(to, name))}`);
    if (!check) rmSync(path.join(to, name));
  }
}

for (const [skill, script] of [['fact-lock', 'fact_lock.py'], ['watermark-scrub', 'watermark_scrub.py'], ['ghostize-lint', 'ghostize_lint.py']]) {
  copyFile(at('skills', skill, 'scripts', script), at('skills/detector-readiness-audit/scripts', script));
}

const skills = readdirSync(at('skills')).filter((name) => existsSync(at('skills', name, 'SKILL.md')));
const plugins = readdirSync(at('plugins')).filter((name) => existsSync(at('plugins', name, '.claude-plugin/plugin.json')));
for (const name of plugins) {
  if (!skills.includes(name)) throw new Error(`plugins/${name} has no canonical skills/${name}`);
  mirror(at('skills', name), at('plugins', name, 'skills', name));
}

if (check && drift.length > 0) {
  console.error(`${drift.join('\n')}\nEdit skills/, then run: node scripts/sync-skills.mjs`);
  process.exit(1);
}
console.log(`${skills.length} skills, ${plugins.length} plugin mirrors: ${check ? 'no drift' : `${drift.length} changes written`}.`);
