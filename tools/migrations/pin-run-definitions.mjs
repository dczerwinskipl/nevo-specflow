#!/usr/bin/env node
// Adds the workflow definition to the open runs of a project checkout that started before runs carried
// one (.execution/history/**/workflow.yaml). A run does the same with its next step; this script is for
// all open runs at once, before the definitions of the project are updated. Run it once in every
// worktree or branch that holds active Specifications.
//
//   node tools/migrations/pin-run-definitions.mjs [--check | --write] <project>
//
// --check (default) changes nothing. --write adds a definition only when the loaded one is exactly the
// one the run is pinned to, lists the other runs, and commits nothing. An interrupted --write is
// finished by running it again in the same checkout. Exit code 1: a Specification could not be read or written, or the
// write was refused. Needs the built packages:
//   pnpm turbo run build --filter=@nevo/specflow-runtime

import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import process from 'node:process';
import { pathToFileURL } from 'node:url';

const usage = 'usage: node tools/migrations/pin-run-definitions.mjs [--check | --write] <project>';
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

const { pinRunDefinitions } = await built('specflow-engine', 'diagnostics.js');
const { sessionStoreCheckoutQuiescence } = await built('specflow-runtime', 'index.js');
const write = flags[0] === '--write';

/** Why a Runtime may be using the project: the check a Close of the CLI makes. */
async function runtimeBlocker(home, root) {
  const verdict = await sessionStoreCheckoutQuiescence({ context: home })({ root });

  if (verdict.quiet) {
    return undefined;
  }

  return verdict.sessionIds.length > 0
    ? `An agent Turn may still run in this checkout (Sessions ${verdict.sessionIds.join(', ')}). Make sure no agent process works there, start the SpecFlow Runtime of this project so that it recovers the Turn, stop it, then run the script again.`
    : 'A SpecFlow Runtime may be using this project. Let its agent Turns end and stop it, then run the script again. If none runs, start the Runtime once and stop it again to clear its record.';
}

const { root, specifications, refusals } = await pinRunDefinitions({
  directory: resolve(project),
  write,
  runtimeBlocker,
});

const labels = {
  carried: 'has its definition',
  missing: 'definition can be added',
  added: 'definition added',
  'no-match':
    'NOT ADDED: the loaded definition is missing or is not the one the run started with; the run cannot go on without that one',
};

console.log(root);
for (const { directory, runs, problem } of specifications) {
  if (runs.length === 0 && problem === undefined) {
    continue;
  }

  console.log(directory);
  for (const { taskId, workflow, state } of runs) {
    const subject = taskId === undefined ? 'Specification' : `Task ${taskId}`;
    const pin = `${workflow.id} ${workflow.revision.slice(0, 12)}`;
    console.log(`  ${subject} (${pin}): ${labels[state]}`);
  }

  if (problem !== undefined) {
    console.log(`  damaged: ${problem}`);
  }
}

const states = specifications.flatMap(({ runs }) => runs.map(({ state }) => state));
const count = (state) => states.filter((entry) => entry === state).length;
console.log(
  `${states.length} open runs: ${count('carried')} with a definition, ${count(write ? 'added' : 'missing')} ${write ? 'added' : 'to add'}, ${count('no-match')} without a match`,
);
for (const refusal of refusals) {
  console.log(`${write ? 'Refused' : '--write would be refused'}: ${refusal}`);
}

if (count('added') > 0) {
  console.log('Review and commit the changed files with Git.');
}

const damaged = specifications.some(({ problem }) => problem !== undefined);
process.exitCode = damaged || (write && refusals.length > 0) ? 1 : 0;
