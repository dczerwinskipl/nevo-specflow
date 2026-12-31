import { randomUUID } from 'node:crypto';
import { rm } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';

import type { SpecFlowEngine } from '../../../application';
import { executeGitMutation } from '../../../git/mutation';
import { executeGit } from '../../../git/process';
import { renameWindowsSafe } from '../../../project/fs/windows-safe-fs';
import { hasIdentityMarker } from '../../../project/workspace/identity';
import { readWorkspaceRegistry } from '../../../project/workspace/registry/registry';
import { deleteConfirmedWork } from '../../../workflow/agent/work-snapshot/close';
import { publishCloseCheckpoint } from '../close/checkpoint';
import { requireQuietCheckout } from '../checkout-quiescence';
import { sweepIntegrationScratch } from '../git/scratch';
import { readCloseJournal } from '../journal/store';
import {
  CloseOperationError,
  isCleanupPending,
  type CloseJournal,
  type GitClosePlan,
} from '../model';
import { retireLifecycleWorkspace } from '../registry-lifecycle';
import { notArchived } from './archived-files';
import { chosenCopies, withChoice } from './classify';
import { classifyOptions } from './decision';
import { codeOf } from './files';
import { exists, inspectWorktree } from './inspect';
import type { CloseCleanup, CloseCleanupReason, CloseFilesChoice, WorktreeFiles } from './model';
import { gitPlanOf } from './plan';
import { preserveFiles } from './preserve';
import {
  removeWorktreeFolder,
  restoreWorktreeFolder,
  type RemovalPort,
  type RemovalStop,
} from './remove';
import { closedFolder, describeWorktreeFiles } from './worktree-files';

/** Why the worktree of a finished Close is still on disk. */
export interface PendingCleanup {
  readonly reason: CloseCleanupReason;
  readonly code?: string;
  /** The name of its folder. */
  readonly worktree: string;
  /** The current files, for `files-need-decision`. */
  readonly files?: WorktreeFiles;
}

export type FinishedClose =
  | { readonly status: 'completed'; readonly journal: CloseJournal }
  | {
      readonly status: 'cleanup-pending';
      readonly journal: CloseJournal;
      readonly cleanup: PendingCleanup;
    };

/**
 * Removes the worktree of a Close that is merged and bound to its target, or leaves it, as the owner
 * chose. The Close is done at this point, so nothing here fails it: what stops the removal is
 * recorded and returned, and the same call continues later, in any process. `files` replaces the
 * recorded decision until the deletion of the folder has begun.
 */
export async function cleanUpClosedWorktree(
  engine: SpecFlowEngine,
  operationId: string,
  files?: CloseFilesChoice,
): Promise<FinishedClose> {
  const recorded = await readCloseJournal(engine.context, operationId);
  if (recorded?.stage === 'completed') {
    return { status: 'completed', journal: recorded };
  }

  if (!recorded || recorded.plan.gitOff || !isCleanupPending(recorded.stage)) {
    throw new CloseOperationError('CLOSE_CONFLICT', 'The Close has no worktree to clean up.');
  }

  let journal = recorded;
  let stop: RemovalStop & { readonly code?: string };
  try {
    journal = await begin(engine, recorded, files);
    await sweepIntegrationScratch(engine).catch(() => undefined);
    const found =
      journal.cleanup?.files?.worktree === 'keep'
        ? await leaveWorktree(engine, journal)
        : await removeWorktree(engine, journal);
    if (!found) {
      return { status: 'completed', journal: await complete(engine, journal) };
    }

    stop = found;
  } catch (error) {
    const code = codeOf(error);
    stop = { reason: 'interrupted', ...(code ? { code } : {}) };
  }

  const { contents, ...pending } = stop;
  const { folder, renamed } = foldersOf(journal);
  const root = (await exists(folder)) ? folder : renamed;

  return {
    status: 'cleanup-pending',
    journal: await recordPending(engine, journal, pending),
    cleanup: {
      ...pending,
      worktree: basename(root),
      ...(contents
        ? {
            files: await describeWorktreeFiles(root, contents, cleanupOf(journal).folder),
          }
        : {}),
    },
  };
}

function cleanupOf(journal: CloseJournal): CloseCleanup {
  return journal.cleanup ?? { folder: journal.plan.slug };
}

function foldersOf(journal: CloseJournal): { readonly folder: string; readonly renamed: string } {
  const { root } = journal.plan.source;

  return { folder: root, renamed: root + '.closing-' + journal.plan.operationId.slice(0, 8) };
}

/** Takes the removal over: another call that is still running can no longer settle or complete it. */
function begin(
  engine: SpecFlowEngine,
  journal: CloseJournal,
  files: CloseFilesChoice | undefined,
): Promise<CloseJournal> {
  const { pending: _pending, ...cleanup } = cleanupOf(journal);

  return checkpoint(engine, journal, {
    ...journal,
    stage: 'disposal-initiated',
    cleanup: { ...withChoice(cleanup, files), attempt: randomUUID() },
  });
}

function checkpoint(
  engine: SpecFlowEngine,
  journal: CloseJournal,
  next: CloseJournal,
): Promise<CloseJournal> {
  return publishCloseCheckpoint(engine, journal, next, {
    onConflict: 'Another call removes the worktree of this Close.',
    onReadbackFailure: 'The state of the worktree removal was not recorded.',
  });
}

async function recordPending(
  engine: SpecFlowEngine,
  journal: CloseJournal,
  pending: NonNullable<CloseCleanup['pending']>,
): Promise<CloseJournal> {
  // `settled` may have been recorded since `journal` was read.
  const current = await readCloseJournal(engine.context, journal.plan.operationId).catch(
    () => undefined,
  );
  if (!current || !isCleanupPending(current.stage) || !isSameAttempt(current, journal)) {
    return current ?? journal;
  }

  return checkpoint(engine, current, {
    ...current,
    cleanup: { ...cleanupOf(current), pending },
  }).catch(() => current);
}

function isSameAttempt(current: CloseJournal | undefined, journal: CloseJournal): boolean {
  return current?.cleanup?.attempt === journal.cleanup?.attempt;
}

/** The workspace is still the one the Close reserved, or its registration is already gone. */
async function isRetirable(engine: SpecFlowEngine, plan: GitClosePlan): Promise<boolean> {
  const registry = await readWorkspaceRegistry(engine.context);
  const source = registry.workspaces.find((item) => item.workspaceId === plan.source.workspaceId);

  return (
    !source ||
    (source.instanceId === plan.source.instanceId &&
      source.root === plan.source.root &&
      !registry.specBindings.some((item) => item.workspaceId === source.workspaceId))
  );
}

async function leaveWorktree(
  engine: SpecFlowEngine,
  journal: CloseJournal,
): Promise<RemovalStop | undefined> {
  const plan = gitPlanOf(journal);
  if (!(await isRetirable(engine, plan))) {
    return { reason: 'worktree-changed' };
  }

  const folders = foldersOf(journal);
  const port = removalPort(engine, journal);
  if ((await port.exists(folders.folder)) && !(await port.isQuiet())) {
    return { reason: 'files-in-use' };
  }

  const stop = await restoreWorktreeFolder(folders, port);
  if (!stop) {
    await retire(engine, plan);
  }

  return stop;
}

async function removeWorktree(
  engine: SpecFlowEngine,
  journal: CloseJournal,
): Promise<RemovalStop | undefined> {
  const plan = gitPlanOf(journal);
  if (!(await isRetirable(engine, plan))) {
    return { reason: 'worktree-changed' };
  }

  const folders = foldersOf(journal);
  const stop =
    (await removeWorktreeFolder(
      {
        ...folders,
        files: journal.cleanup?.files,
        settled: journal.cleanup?.settled === true,
      },
      removalPort(engine, journal),
    )) ?? (await unregisterFromGit(engine, folders));
  if (!stop) {
    await retire(engine, plan);
  }

  return stop;
}

function removalPort(engine: SpecFlowEngine, journal: CloseJournal): RemovalPort {
  const plan = gitPlanOf(journal);
  const { project } = engine.context;
  const integrated = journal.archive?.committedHead ?? plan.source.head;

  return {
    exists,
    rename: (from, to) => renameWindowsSafe(from, to, { directory: true }),
    deleteTree: (folder) => rm(folder, { recursive: true, maxRetries: 8, retryDelay: 100 }),
    isWorktree: (folder) =>
      hasIdentityMarker(engine.context, {
        root: folder,
        workspaceId: plan.source.workspaceId,
        instanceId: plan.source.instanceId,
      }),
    async inspect(folder) {
      const options = await classifyOptions(engine, plan);
      const worktree = await inspectWorktree(folder, project.gitCommonDir, options);

      if (worktree.head !== integrated || worktree.branch !== plan.source.branch) {
        return undefined;
      }

      const { contents } = worktree;

      return journal.request === undefined
        ? contents
        : {
            ...contents,
            changed: await notArchived(folder, contents.changed, plan.slug, journal.request),
          };
    },
    isQuiet: () =>
      requireQuietCheckout(engine, {
        workspaceId: plan.source.workspaceId,
        root: plan.source.root,
      }).then(
        () => true,
        (error: unknown) => {
          if (error instanceof CloseOperationError && error.code === 'CLOSE_BLOCKED') {
            return false;
          }

          throw error;
        },
      ),
    preserve: (folder, contents) =>
      preserveFiles({
        root: folder,
        destination: join(project.homeRoot, closedFolder(cleanupOf(journal).folder)),
        copy: contents.copy,
        remove: contents.remove,
        chosen: chosenCopies(contents, journal.cleanup?.files),
        operationId: plan.operationId,
      }),
    async settle() {
      await checkpoint(engine, journal, {
        ...journal,
        cleanup: { ...cleanupOf(journal), settled: true },
      });
    },
    isCurrent: async () =>
      isSameAttempt(await readCloseJournal(engine.context, plan.operationId), journal),
  };
}

/**
 * Removes the Git registration of a worktree whose folder is gone. Git may know the folder under
 * either name; it deletes nothing itself, because it is only asked when nothing is there.
 */
async function unregisterFromGit(
  engine: SpecFlowEngine,
  { folder, renamed }: { readonly folder: string; readonly renamed: string },
): Promise<RemovalStop | undefined> {
  const { homeRoot } = engine.context.project;
  const listed = await executeGit(homeRoot, ['worktree', 'list', '--porcelain', '-z']);
  if (listed.exitCode !== 0) {
    throw new CloseOperationError('CLOSE_UNAVAILABLE', 'Git cannot list the worktrees.');
  }

  const registered = new Set(
    listed.stdout
      .split('\0')
      .filter((line) => line.startsWith('worktree '))
      .map((line) => resolve(line.slice('worktree '.length))),
  );
  for (const root of [folder, renamed].filter((path) => registered.has(resolve(path)))) {
    if (await exists(root)) {
      return { reason: 'worktree-changed' };
    }

    const removed = await executeGitMutation(homeRoot, ['worktree', 'remove', '--', root]);
    if (removed.exitCode !== 0) {
      throw new CloseOperationError('CLOSE_UNAVAILABLE', 'Git keeps the worktree registered.');
    }
  }

  return undefined;
}

async function retire(engine: SpecFlowEngine, plan: GitClosePlan): Promise<void> {
  await retireLifecycleWorkspace(engine.context, {
    operationId: plan.operationId,
    workspaceId: plan.source.workspaceId,
    instanceId: plan.source.instanceId,
    root: plan.source.root,
  });
}

async function complete(engine: SpecFlowEngine, started: CloseJournal): Promise<CloseJournal> {
  const journal = await readCloseJournal(engine.context, started.plan.operationId);
  if (journal?.stage !== 'disposal-initiated' || !isSameAttempt(journal, started)) {
    throw new CloseOperationError('CLOSE_CONFLICT', 'Another call finished this Close.');
  }

  // The last step before `completed` (ADR 0037): exactly the recorded set, never what exists now.
  if (journal.plan.kind === 'specification-close') {
    await deleteConfirmedWork(engine.context.project.homeRoot, journal.securedWork ?? []);
  }

  const { attempt: _attempt, settled: _settled, ...cleanup } = cleanupOf(journal);

  return checkpoint(engine, journal, {
    ...journal,
    cleanup,
    stage: 'completed',
    outcome:
      cleanup.files?.worktree === 'keep'
        ? 'integrated-worktree-kept'
        : journal.plan.kind === 'specification-close'
          ? 'integrated-and-removed'
          : 'worktree-integrated-and-removed',
  });
}
