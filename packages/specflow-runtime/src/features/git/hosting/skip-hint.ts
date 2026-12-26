import { readFile } from 'node:fs/promises';
import { basename, join } from 'node:path';

import type { CiSkipHint } from '@nevo/specflow-contracts/specs';
import { changesOnlyRecords } from '@nevo/specflow-engine';

import { secondsRun } from './ci-summary';
import type { HostedCheck, HostedDetails } from './port';

/** Shorter runs are not worth a hint. */
const WORTH_SECONDS = 120;
/** `specs/**`, `!specs/**`, `startsWith(…, 'specs/')`: a file that names it already decides. */
const NAMES_RECORDS = /(?<![\w./-])(?:\.\/)?specs\//u;

/**
 * The file whose checks ran longest: they ran for minutes although the change request changes only SpecFlow's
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

  const byFile = new Map<string, HostedCheck[]>();
  for (const check of checks) {
    if (check.definition !== undefined) {
      byFile.set(check.definition, [...(byFile.get(check.definition) ?? []), check]);
    }
  }

  const long = [...byFile]
    .map(([path, own]) => ({ path, own, seconds: secondsRun(own, now) ?? 0 }))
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

  for (const { path, own, seconds } of long) {
    const text = await readFile(join(root, path), 'utf8').catch(() => undefined);
    if (text !== undefined && !NAMES_RECORDS.test(text)) {
      return { file: basename(path), seconds, required: own.some((check) => check.required) };
    }
  }

  return undefined;
}
