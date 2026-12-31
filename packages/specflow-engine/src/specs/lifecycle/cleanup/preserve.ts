import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { copyFile, lstat, mkdir, readlink, rm, writeFile } from 'node:fs/promises';
import { dirname, extname, join } from 'node:path';

import { renameWindowsSafe } from '../../../project/fs/windows-safe-fs';
import { LOCAL_FOLDER, removedIn } from './classify';
import { inParallel, isMissing, walk } from './files';

export interface PreserveRequest {
  /** The worktree, at the folder it has now. */
  readonly root: string;
  readonly destination: string;
  /** Paths below `.nevo/local/`: they keep their place without that prefix. */
  readonly copy: readonly string[];
  /** Those inside of `copy` are not copied. */
  readonly remove: readonly string[];
  /** The asked files the owner keeps: they go below `files/`. */
  readonly chosen: readonly string[];
  readonly operationId: string;
}

/**
 * Copies what is kept of a worktree and proves every copy by its hash; it throws unless all of it is
 * at the destination. An existing file is never replaced: the same content counts as copied, so a
 * repeated run changes nothing and returns true, and another content gets a name with the start of
 * the operation ID.
 * A link is not followed; its target is written to a `<name>.link.txt` file.
 */
export async function preserveFiles(request: PreserveRequest): Promise<boolean> {
  const { root, destination, operationId } = request;
  const suffix = operationId.slice(0, 8);
  const leftOutOf = removedIn(request);
  let known = true;
  const places = [
    ...request.copy.map((path) => ({
      path,
      target: path.slice(LOCAL_FOLDER.length),
      isLeftOut: leftOutOf(path),
    })),
    ...request.chosen.map((path) => ({ path, target: 'files/' + path, isLeftOut: undefined })),
  ];
  for (const { path, target, isLeftOut } of places) {
    const source = join(root, path);
    await inParallel(walk(source, isLeftOut), async (file) => {
      const from = join(source, file.path);
      const to = join(destination, target, file.path);
      const written = file.link
        ? await keep(await linkNote(from), to + '.link.txt', suffix)
        : await keep({ hash: await hashFile(from), write: (as) => copyFile(from, as) }, to, suffix);
      if (written) {
        known = false;
      }
    });
  }

  return known;
}

interface Content {
  readonly hash: string;
  readonly write: (path: string) => Promise<void>;
}

async function linkNote(path: string): Promise<Content> {
  const target = (await readlink(path)) + '\n';

  return {
    hash: createHash('sha256').update(target, 'utf8').digest('hex'),
    write: (as) => writeFile(as, target, 'utf8'),
  };
}

/** False when the content is already there. */
async function keep(content: Content, target: string, suffix: string): Promise<boolean> {
  await mkdir(dirname(target), { recursive: true });
  for (let attempt = 0; ; attempt += 1) {
    const candidate = nameOf(target, suffix, attempt);
    const existing = await hashOf(candidate);
    if (existing === content.hash) {
      return false;
    }

    if (existing === undefined) {
      await writeVerified(content, candidate, candidate + '.' + suffix + '.part');

      return true;
    }
  }
}

/** `report.md`, `report.1a2b3c4d.md`, `report.1a2b3c4d-2.md`, ... */
function nameOf(target: string, suffix: string, attempt: number): string {
  if (attempt === 0) {
    return target;
  }

  const extension = extname(target);
  const stem = extension ? target.slice(0, -extension.length) : target;

  return stem + '.' + suffix + (attempt === 1 ? '' : '-' + String(attempt)) + extension;
}

/** Complete and verified before it gets its name, so an interrupted copy never looks like one. */
async function writeVerified(content: Content, target: string, partial: string): Promise<void> {
  try {
    await content.write(partial);
    if ((await hashFile(partial)) !== content.hash) {
      throw new Error('A copied file differs from its original.');
    }

    await renameWindowsSafe(partial, target);
  } catch (error) {
    await rm(partial, { force: true }).catch(() => undefined);

    throw error;
  }
}

/** Undefined when nothing is there; an entry that is not a file never equals a content. */
async function hashOf(path: string): Promise<string | undefined> {
  try {
    return (await lstat(path)).isFile() ? await hashFile(path) : 'not a file';
  } catch (error) {
    if (isMissing(error)) {
      return undefined;
    }

    throw error;
  }
}

async function hashFile(path: string): Promise<string> {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path) as AsyncIterable<Buffer>) {
    hash.update(chunk);
  }

  return hash.digest('hex');
}
