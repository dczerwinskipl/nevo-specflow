#!/usr/bin/env node
// Converts the workflow runs of a project checkout from one file per run to a state file and one file
// per history entry (.execution/history/). A one-time step after the upgrade that introduced the
// format; run it once in every worktree or branch that holds Specifications.
//
//   node tools/migrations/split-run-history.mjs [--check | --write] <project>
//
// --check (default) changes nothing. --write converts the files and commits nothing; while any
// Specification is damaged it changes nothing. An interrupted --write is finished by running it again.
// Exit code 1: a Specification is damaged or was not converted, or the write was refused. Needs the
// built packages:
//   pnpm turbo run build --filter=@nevo/specflow-runtime

import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import process from 'node:process';
import { pathToFileURL } from 'node:url';

const usage = 'usage: node tools/migrations/split-run-history.mjs [--check | --write] <project>';
const flags = process.argv.slice(2).filter((argument) => argument.startsWith('-'));
const [project, ...extra] = process.argv.slice(2).filter((argument) => !argument.startsWith('-'));
if (
  project === undefined ||
  extra.length > 0 ||
  flags.length > 1 ||
  flags.some((flag) => flag !== '--check' && flag !== '--write')
) {
  console.error(usage);
  process.exit(2);
}

const built = (name, file) => {
  const path = join(import.meta.dirname, '..', '..', 'packages', name, 'dist', file);
  if (!existsSync(path)) {
    console.error('Build first: pnpm turbo run build --filter=@nevo/specflow-runtime');
    process.exit(2);
  }

  return import(pathToFileURL(path).href);
};

const { migrateRunHistory } = await built('specflow-engine', 'diagnostics.js');
const { sessionStoreCheckoutQuiescence } = await built('specflow-runtime', 'index.js');
const write = flags[0] === '--write';

/** Why a Runtime may be using the project: the check a Close of the CLI makes. */
async function runtimeBlocker(home, root) {
  const verdict = await sessionStoreCheckoutQuiescence({ context: home })({ root });

  if (verdict.quiet) {
    return undefined;
  }

  return verdict.sessionIds.length > 0
    ? `An agent Turn may still run in this checkout (Sessions ${verdict.sessionIds.join(', ')}). Make sure no agent process works there, start the SpecFlow Runtime of this project so that it recovers the Turn, stop it, then run the conversion again.`
    : 'A SpecFlow Runtime may be using this project. Let its agent Turns end and stop it, then run the conversion again. If none runs, start the Runtime once and stop it again to clear its record.';
}

const { root, specifications, refusals } = await migrateRunHistory({
  directory: resolve(project),
  write,
  runtimeBlocker,
});

console.log(root);
for (const { directory, format, runs, entries, activeAttempts, problem } of specifications) {
  const active = activeAttempts > 0 ? `, ${activeAttempts} active` : '';
  const read = format === 'damaged' ? '' : `, ${entries} entries${active}`;
  console.log(`${format.padEnd(9)} ${directory}: ${runs} runs${read}`);
  if (problem !== undefined) {
    console.log(`          ${problem}`);
  }
}

const count = (format) => specifications.filter((entry) => entry.format === format).length;
console.log(
  ['old', 'converted', 'new', 'damaged'].map((format) => `${count(format)} ${format}`).join(', '),
);
for (const refusal of refusals) {
  console.log(`${write ? 'Refused' : '--write would be refused'}: ${refusal}`);
}

if (count('converted') > 0) {
  console.log('Review and commit the changed files with Git.');
}

process.exitCode = count('damaged') > 0 || (write && refusals.length > 0) ? 1 : 0;
