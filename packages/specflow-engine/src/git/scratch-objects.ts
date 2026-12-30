import { AsyncLocalStorage } from 'node:async_hooks';
import type { ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { commonDirectoryOf, gitDirectoryOf } from '../version-control/git/directory';
import { GitCapabilityError } from './errors';

/** An object store of its own that also sees every object of a repository. */
export class ScratchObjects {
  readonly id = randomUUID();
  readonly #root: string;
  readonly #running = new Set<Promise<void>>();
  #directory: Promise<string> | undefined;
  #closed = false;

  constructor(root: string) {
    this.#root = root;
  }

  /**
   * What makes a command use it; `undefined` while nothing was written to it. `writes`: the command
   * makes objects, so the folder is created now.
   */
  async environment(
    writes: boolean,
  ): Promise<{ readonly GIT_OBJECT_DIRECTORY: string } | undefined> {
    if (this.#closed) {
      throw new GitCapabilityError('GIT_OPERATION_FAILED', 'The read has ended.');
    }

    if (writes) {
      this.#directory ??= createStore(this.#root);
    }

    return this.#directory && { GIT_OBJECT_DIRECTORY: await this.#directory };
  }

  /** A process that still runs would write into the folder again after it is removed. */
  waitFor(child: ChildProcess): void {
    const ended = new Promise<void>((resolve) => {
      child.once('exit', () => resolve()).once('error', () => resolve());
    }).then(() => {
      this.#running.delete(ended);
    });
    this.#running.add(ended);
  }

  async remove(): Promise<void> {
    this.#closed = true;
    while (this.#running.size > 0) {
      await Promise.all(this.#running);
    }

    const directory = await this.#directory?.catch(() => undefined);
    if (directory !== undefined) {
      await rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(
        () => undefined,
      );
    }
  }
}

async function createStore(root: string): Promise<string> {
  const gitDirectory = await gitDirectoryOf(root);
  if (gitDirectory === undefined) {
    throw new GitCapabilityError('NOT_GIT_REPOSITORY', 'The checkout has no Git directory.');
  }

  const objects = join(await commonDirectoryOf(gitDirectory), 'objects');
  const directory = await mkdtemp(join(tmpdir(), 'nevo-objects-'));
  try {
    await mkdir(join(directory, 'info'));
    // Not GIT_ALTERNATE_OBJECT_DIRECTORIES: it splits a path at `:` or `;`.
    await writeFile(join(directory, 'info', 'alternates'), objects + '\n');
  } catch (error) {
    await rm(directory, { recursive: true, force: true }).catch(() => undefined);

    throw error;
  }

  return directory;
}

const scope = new AsyncLocalStorage<ScratchObjects | undefined>();

export const currentScratchObjects = (): ScratchObjects | undefined => scope.getStore();

/**
 * Runs a read that has to make objects, such as a simulated merge. They go to a folder in the system's
 * temporary directory, which is removed when the read ends, and never to the repository. Every Git read
 * in it finds them; an object id taken out of it names nothing afterwards. `executeGitMutation` does not
 * take part.
 */
export async function withScratchObjects<T>(root: string, work: () => Promise<T>): Promise<T> {
  if (scope.getStore() !== undefined) {
    return work();
  }

  const scratch = new ScratchObjects(root);
  try {
    return await scope.run(scratch, work);
  } finally {
    await scratch.remove();
  }
}
