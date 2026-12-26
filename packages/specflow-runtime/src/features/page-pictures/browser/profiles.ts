import { createHash } from 'node:crypto';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/** The temporary directories of the browsers of one Runtime: a profile is used once. */
export interface BrowserProfiles {
  create(): Promise<string>;
  remove(directory: string): Promise<void>;
  /** Removes those of an earlier Runtime over the same store. */
  sweep(): Promise<void>;
}

/** `owner` tells the Runtimes of a workstation apart: one never removes the profile of another. */
export function createBrowserProfiles(owner: string, parent: string = tmpdir()): BrowserProfiles {
  // Short, because a browser fails when the path of a socket in its profile is too long.
  const prefix = `nevo-view-${createHash('sha256').update(owner).digest('hex').slice(0, 12)}-`;

  // A browser that closes on Windows holds a file for a moment longer.
  const remove = (directory: string) =>
    rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });

  return {
    create: () => mkdtemp(join(parent, prefix)),
    remove,
    async sweep() {
      const names = await readdir(parent).catch(() => []);
      const left = names.filter((name) => name.startsWith(prefix));
      await Promise.allSettled(left.map((name) => remove(join(parent, name))));
    },
  };
}
