import { readFile } from 'node:fs/promises';
import { basename, join } from 'node:path';

import type { CiSkipHint } from '@nevo/specflow-contracts/specs';
import { changesOnlyRecords } from '@nevo/specflow-engine';

import { secondsRun } from './ci-summary';
import type { HostedCheck, HostedDetails } from './port';

/** Shorter runs are not worth a hint. */
const WORTH_SECONDS = 120;
/** Only a plain file name of this folder is ever read. */
const WORKFLOW = /^\.github\/workflows\/[\w-][\w.-]*\.ya?ml$/u;
/** `specs/**`, `!specs/**`, `startsWith(…, 'specs/')`: a workflow that names it already decides. */
const NAMES_RECORDS = /(?<![\w./-])(?:\.\/)?specs\//u;

/**
 * The longest workflow that ran for minutes although the change request changes only SpecFlow's
 * records, and whose file in the checkout names no such path. It is advice, so whatever cannot be
 * read here gives none.
 */
export async function findSkipHint(
  root: string,
  { change, checks = [] }: HostedDetails,
  now: number,
): Promise<CiSkipHint | undefined> {
  if (change.ci?.result !== 'passed' && change.ci?.result !== 'failed') {
    return undefined;
  }

  const workflows = new Map<string, HostedCheck[]>();
  for (const check of checks) {
    if (check.definition !== undefined && WORKFLOW.test(check.definition)) {
      workflows.set(check.definition, [...(workflows.get(check.definition) ?? []), check]);
    }
  }

  const long = [...workflows]
    .map(([file, jobs]) => ({ file, jobs, seconds: secondsRun(jobs, now) ?? 0 }))
    .filter(({ seconds }) => seconds > WORTH_SECONDS)
    .sort((a, b) => b.seconds - a.seconds);
  if (long.length === 0) {
    return undefined;
  }

  // The checks were read: Git that fails here takes away the advice and not the answer.
  const { baseCommit, headCommit } = change;
  if (!(await changesOnlyRecords(root, baseCommit, headCommit).catch(() => false))) {
    return undefined;
  }

  for (const { file, jobs, seconds } of long) {
    const text = await readFile(join(root, file), 'utf8').catch(() => undefined);
    if (text !== undefined && !NAMES_RECORDS.test(text)) {
      return { workflow: basename(file), seconds, required: jobs.some((job) => job.required) };
    }
  }

  return undefined;
}
