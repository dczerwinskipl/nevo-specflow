import { lstat } from 'node:fs/promises';

import type { GitCommandResult } from '../../git/process';
import { isAbsent } from '../../specs/document-rules/errno';

const LOCK_RETRIES = 3;
const LOCK_RETRY_MS = 200;
/** How often a refused index lock or ref lock is tried again. */
const REFUSED_LOCK_RETRIES = LOCK_RETRIES * 4;

export async function exists(path: string): Promise<boolean> {
  try {
    await lstat(path);

    return true;
  } catch (error) {
    if (isAbsent(error)) {
      return false;
    }

    throw error;
  }
}

export async function indexUnlocked(lockPath: string): Promise<boolean> {
  for (let attempt = 0; attempt <= LOCK_RETRIES; attempt++) {
    if (!(await exists(lockPath))) {
      return true;
    }

    if (attempt < LOCK_RETRIES) {
      await delay(LOCK_RETRY_MS);
    }
  }

  return false;
}

/** Git refused to take the lock of the index or of a ref: it refuses before changing anything. */
export function lockRefused(stderr: string): boolean {
  return /index\.lock|cannot lock ref|Unable to create '[^']*\.lock'/u.test(stderr);
}

/** Runs a Git command again while another writer holds its lock: a refused lock changed nothing. */
export async function withLockRetry(
  run: () => Promise<GitCommandResult>,
  mayRetry: () => Promise<boolean> = () => Promise.resolve(true),
): Promise<GitCommandResult> {
  let result = await run();
  for (
    let attempt = 0;
    attempt < REFUSED_LOCK_RETRIES &&
    result.exitCode !== 0 &&
    lockRefused(result.stderr) &&
    (await mayRetry());
    attempt++
  ) {
    await delay(LOCK_RETRY_MS);
    result = await run();
  }

  return result;
}

const delay = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
