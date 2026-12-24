import { readdir, realpath } from 'node:fs/promises';
import { join } from 'node:path';

import { executeGit } from '../../../git/process';
import {
  ProjectHomeError,
  resolveProjectHome,
  type ResolvedProjectHome,
} from '../../../project/home/home';
import { EXECUTION_DIRECTORY } from '../../../specs/execution-paths';
import { SPECIFICATION_ROOT } from '../../../specs/repository';

/** What the one-time conversions of a checkout share (`tools/migrations/`). */

export async function checkoutRoot(directory: string): Promise<string> {
  const result = await executeGit(directory, ['rev-parse', '--show-toplevel']);
  if (result.exitCode !== 0) {
    throw new Error(`"${directory}" is not in a Git checkout.`);
  }

  return realpath(result.stdout.trim());
}

/** The Project Home, or `undefined` in a clone SpecFlow never ran in (no local state to protect). */
export async function projectHome(root: string): Promise<ResolvedProjectHome | undefined> {
  try {
    return await resolveProjectHome({ cwd: root });
  } catch (error) {
    if (error instanceof ProjectHomeError && error.code === 'PROJECT_HOME_NOT_FOUND') {
      return undefined;
    }

    throw error;
  }
}

/** The names in a folder; none when it does not exist. */
export async function namesIn(folder: string): Promise<string[]> {
  try {
    return (await readdir(folder)).sort();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return [];
    }

    throw error;
  }
}

/** The Specifications with execution state, active ones first, relative to the checkout. */
export async function specificationDirectories(root: string): Promise<string[]> {
  const found: string[] = [];
  for (const place of ['active', 'archive']) {
    for (const slug of await namesInDirectory(join(root, SPECIFICATION_ROOT, place))) {
      const directory = `${SPECIFICATION_ROOT}/${place}/${slug}`;
      if ((await namesIn(join(root, directory, EXECUTION_DIRECTORY))).length > 0) {
        found.push(directory);
      }
    }
  }

  return found;
}

async function namesInDirectory(folder: string): Promise<string[]> {
  const names = await namesIn(folder);
  if (names.length === 0) {
    return [];
  }

  return (await readdir(folder, { withFileTypes: true }))
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
}

export const messageOf = (error: unknown) =>
  error instanceof Error ? error.message : String(error);
