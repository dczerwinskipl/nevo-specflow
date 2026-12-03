import { randomUUID } from 'node:crypto';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';

import {
  readFileWindowsSafe,
  renameWindowsSafe,
  type RenameOperations,
  type TransientRetryOptions,
} from '@nevo/specflow-engine';

/** Replaces the rename (and its retry timing) in tests. */
export type RecordRenameOptions = TransientRetryOptions & { readonly fs?: RenameOperations };

/**
 * Writes one Create record file through a staged file and a rename, so a crash leaves the previous
 * record or the new one, never half. Progress polling reads the same file, and on Windows a rename
 * over a file another handle has open fails with a transient EPERM: the rename retries those.
 */
export async function writeRecordFile(
  path: string,
  text: string,
  options: RecordRenameOptions = {},
): Promise<void> {
  const directory = dirname(path);
  await mkdir(directory, { recursive: true });
  const staged = join(directory, `.${basename(path)}.${randomUUID()}.tmp`);
  await writeFile(staged, text, { flag: 'wx', mode: 0o600 });
  try {
    await renameWindowsSafe(staged, path, options);
  } catch (error) {
    await rm(staged, { force: true });

    throw error;
  }
}

/** Reads a record file that a writer may be replacing right now; `undefined` when it is missing. */
export async function readRecordFile(path: string): Promise<string | undefined> {
  try {
    return await readFileWindowsSafe(path);
  } catch (error) {
    if (
      typeof error === 'object' &&
      error !== null &&
      (error as { code?: unknown }).code === 'ENOENT'
    ) {
      return undefined;
    }

    throw error;
  }
}
