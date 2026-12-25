import { randomUUID } from 'node:crypto';
import { access, mkdir, open, readdir, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';

import { renameWindowsSafe } from '@nevo/specflow-engine';

const hasCode = (error: unknown, code: string) => (error as NodeJS.ErrnoException).code === code;

/**
 * The content of artifact versions: one file per content, named by its digest. `directory` holds
 * nothing else. The caller runs `write` and `keepOnly` one at a time.
 */
export function createContentFiles(directory: string) {
  return {
    /** Whole or not there: a crash leaves at most a staged file, which the next sweep removes. */
    async write(digest: string, data: Buffer): Promise<void> {
      const path = join(directory, digest);
      const present = await access(path).then(
        () => true,
        () => false,
      );
      if (present) {
        return;
      }

      await mkdir(directory, { recursive: true });
      const staged = join(directory, `${digest}.${randomUUID()}.tmp`);
      const handle = await open(staged, 'wx', 0o600);
      try {
        await handle.writeFile(data);
        await handle.sync();
      } finally {
        await handle.close();
      }

      await renameWindowsSafe(staged, path);
    },
    /** `undefined` when the file is gone. */
    async read(digest: string): Promise<Buffer | undefined> {
      try {
        return await readFile(join(directory, digest));
      } catch (error) {
        if (hasCode(error, 'ENOENT')) {
          return undefined;
        }

        throw error;
      }
    },
    /** Removes every other file. One that Windows keeps locked goes in a later sweep. */
    async keepOnly(digests: ReadonlySet<string>): Promise<void> {
      const names = await readdir(directory).catch((error: unknown) => {
        if (hasCode(error, 'ENOENT')) {
          return [];
        }

        throw error;
      });
      for (const name of names) {
        if (!digests.has(name)) {
          await rm(join(directory, name), { force: true }).catch(() => undefined);
        }
      }
    },
  };
}
