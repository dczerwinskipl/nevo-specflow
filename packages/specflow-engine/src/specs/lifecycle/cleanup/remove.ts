import { isDecided, type WorktreeContents } from './classify';
import { codeOf } from './files';
import type { CloseCleanupReason, CloseFilesChoice } from './model';

/** The steps of a removal that touch the disk, Git and the journal. */
export interface RemovalPort {
  exists(folder: string): Promise<boolean>;
  rename(from: string, to: string): Promise<void>;
  /** Deletes a folder with everything in it; a link in it is deleted, never followed. */
  deleteTree(folder: string): Promise<void>;
  /** Whether the folder is the worktree the Close is for, by its identity marker. */
  isWorktree(folder: string): Promise<boolean>;
  /** Undefined when its branch or commit is not the integrated one. */
  inspect(folder: string): Promise<WorktreeContents | undefined>;
  /** False while an agent works in the worktree. */
  isQuiet(): Promise<boolean>;
  /** Copies, and verifies, every file the Close keeps; true when it had all of them already. */
  preserve(folder: string, contents: WorktreeContents): Promise<boolean>;
  /** Records that the renamed folder may be deleted; throws when another call took over. */
  settle(): Promise<void>;
  /** Whether this call is still the one that removes the worktree. */
  isCurrent(): Promise<boolean>;
}

export interface Removal {
  readonly folder: string;
  /** Next to {@link folder}: a rename within one directory, which fails while a file is open. */
  readonly renamed: string;
  readonly files: CloseFilesChoice | undefined;
  /** An earlier call recorded {@link RemovalPort.settle}. */
  readonly settled: boolean;
}

/** Why the folder is still there; the contents only for `files-need-decision`. */
export interface RemovalStop {
  readonly reason: CloseCleanupReason;
  readonly contents?: WorktreeContents;
}

/**
 * Deletes the folder of a worktree. Each step looks at what is on the disk, so a call continues
 * where an interrupted one stopped. The folder is renamed first: nothing can write to it under its
 * known path any more, and on Windows an open file keeps the rename from happening. Then it is
 * inspected again, and deleted only when every file in it is still accounted for. Until that is
 * recorded, a stop puts the folder back.
 *
 * On Linux and macOS a program that has the folder open goes on writing to it after the rename. What
 * it writes between the last look at the files and the deletion is lost.
 */
export async function removeWorktreeFolder(
  removal: Removal,
  port: RemovalPort,
): Promise<RemovalStop | undefined> {
  const { folder, renamed, settled } = removal;
  if (!settled) {
    const stop = (await port.exists(renamed))
      ? await settleRenamed(removal, port)
      : (await port.exists(folder))
        ? ((await renameChecked(removal, port)) ?? (await settleRenamed(removal, port)))
        : undefined;
    if (stop) {
      return stop;
    }
  }

  return (await port.exists(renamed)) ? inUse(() => port.deleteTree(renamed)) : undefined;
}

/** Puts a folder back that an interrupted call renamed; the worktree stays. */
export async function restoreWorktreeFolder(
  { folder, renamed, settled }: Omit<Removal, 'files'>,
  port: Pick<RemovalPort, 'exists' | 'isWorktree' | 'rename'>,
): Promise<RemovalStop | undefined> {
  if (settled || !(await port.exists(renamed)) || (await port.exists(folder))) {
    return undefined;
  }

  return (await port.isWorktree(renamed))
    ? inUse(() => port.rename(renamed, folder))
    : { reason: 'worktree-changed' };
}

async function renameChecked(
  { folder, renamed, files }: Removal,
  port: RemovalPort,
): Promise<RemovalStop | undefined> {
  if (!(await port.isWorktree(folder))) {
    return { reason: 'worktree-changed' };
  }

  const stop = undecided(await port.inspect(folder), files);
  if (stop) {
    return stop;
  }

  return (await port.isQuiet())
    ? inUse(() => port.rename(folder, renamed))
    : { reason: 'files-in-use' };
}

async function settleRenamed(
  removal: Removal,
  port: RemovalPort,
): Promise<RemovalStop | undefined> {
  const { renamed, files } = removal;
  if (!(await port.isWorktree(renamed))) {
    return { reason: 'worktree-changed' };
  }

  const putBack = async () => {
    // Another call may have settled the folder meanwhile, and be deleting it.
    if (await port.isCurrent()) {
      await restoreWorktreeFolder(removal, port);
    }
  };

  try {
    const stop = await preserveChecked(renamed, files, port);
    await (stop ? putBack() : port.settle());

    return stop;
  } catch (error) {
    await putBack();

    throw error;
  }
}

/** Copies the kept files, and looks again whether a program changed the folder meanwhile. */
async function preserveChecked(
  renamed: string,
  files: CloseFilesChoice | undefined,
  port: RemovalPort,
): Promise<RemovalStop | undefined> {
  for (const pass of ['copy', 'check'] as const) {
    const contents = await port.inspect(renamed);
    const stop = undecided(contents, files);
    if (stop || !contents) {
      return stop;
    }

    const known = await port.preserve(renamed, contents);
    if (pass === 'check' && !known) {
      return { reason: 'files-in-use' };
    }
  }

  return undefined;
}

function undecided(
  contents: WorktreeContents | undefined,
  files: CloseFilesChoice | undefined,
): RemovalStop | undefined {
  if (!contents || contents.changed.length > 0) {
    return { reason: 'worktree-changed' };
  }

  return isDecided(contents, files) ? undefined : { reason: 'files-need-decision', contents };
}

const IN_USE: ReadonlySet<string | undefined> = new Set([
  'EPERM',
  'EBUSY',
  'EACCES',
  'ENOTEMPTY',
  'EEXIST',
]);

async function inUse(action: () => Promise<void>): Promise<RemovalStop | undefined> {
  try {
    await action();

    return undefined;
  } catch (error) {
    if (IN_USE.has(codeOf(error))) {
      return { reason: 'files-in-use' };
    }

    throw error;
  }
}
