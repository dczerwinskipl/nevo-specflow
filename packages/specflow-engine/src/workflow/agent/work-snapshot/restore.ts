import type { RestoredWork } from '../../operations/step-context';
import type { WorkflowSubject } from '../../state/model';
import type { AgentAttemptDependencies } from '../dependencies';
import { AGENT_DIRTY_FILE_BYTES_MAX, type AgentInheritedWork } from '../journal/model';
import { readGitBlob } from '../../../git/blob';
import type { AgentContextSource } from '../context/gather';
import { applyRestore, listRefs, lsTree, planRestore, updateRefs } from './git';
import { inSectionWithoutLease } from './lease';
import type { WorkSnapshotManifest } from './manifest';
import { readOwnSnapshot } from './runner';
import { parseWorkRef, WORK_REF_ROOT } from './refs';

/**
 * Restore of set-aside or discarded work at the next start of its step (ADR 0037). The owner's Restore marks the
 * work (`restore-requested`); the next new agent attempt of that step brings its files back before
 * the agent runs, inside the start's section and with the checkout free of any commit:
 *
 * 1. planned (`planRestore`): only onto a base where none of the files changed (tiers A and B), each
 *    file clean now; otherwise the start is refused, naming the paths, and the work stays secured;
 * 2. applied and verified (`applyRestore`);
 * 3. the new attempt records it (`inherited`), so its baseline holds the restored files;
 * 4. the ref is deleted.
 *
 * The ref is the record: a start a crash or a refusal cut short after step 2 finds it again, and the
 * files already restored count as clean (`resumed`). One that crashed after step 3 finds the attempt
 * that inherited it and only deletes the ref.
 */

export interface PendingRestore {
  readonly root: string;
  readonly ref: string;
  readonly sha: string;
  readonly base: string;
  readonly index: string;
  readonly manifest: WorkSnapshotManifest;
}

const sameSubject = (a: WorkflowSubject, b: WorkflowSubject): boolean =>
  a.specId === b.specId &&
  a.kind === b.kind &&
  (a.kind !== 'task' || (b.kind === 'task' && a.taskId === b.taskId));

/** The work the owner asked to restore at the next start of `step` of `subject`, if any. */
export async function pendingRestoreOf(
  dependencies: Pick<AgentAttemptDependencies, 'work'>,
  workspaceId: string,
  subject: WorkflowSubject,
  step: string,
): Promise<PendingRestore | undefined> {
  const root = await dependencies.work?.root(workspaceId);
  if (root === undefined) {
    return undefined;
  }

  for (const row of await listRefs(root, `${WORK_REF_ROOT}/restore-requested/${subject.specId}/`)) {
    const parsed = parseWorkRef(row.ref);
    if (parsed === undefined || !sameSubject(parsed.subject, subject)) {
      continue;
    }

    const own = await readOwnSnapshot(root, row.sha, parsed.attemptId);
    if (own.manifest.step === step) {
      return { root, ref: row.ref, sha: row.sha, ...own };
    }
  }

  return undefined;
}

/** Refuses a restore that would need a merge or touch a changed file; nothing is written. */
export async function planPendingRestore(pending: PendingRestore): Promise<void> {
  await planRestore(pending.root, pending.base, pending.manifest, { index: pending.index });
}

/**
 * `source` as it reads the single files of the checkout (the agent profile) once `pending` is
 * restored, so a start is judged and briefed on them before any file is written.
 */
export function withRestoredFiles(
  source: AgentContextSource,
  pending: PendingRestore,
): AgentContextSource {
  const restored = new Map(pending.manifest.paths.map((entry) => [entry.path, entry.sha256]));
  const read = async (path: string, maxBytes: number) => {
    const file = (await lsTree(pending.root, pending.sha, [path])).get(path);

    return file && (await readGitBlob(pending.root, file.oid, maxBytes));
  };

  return {
    ...source,
    async singleFile(specId, path, budget) {
      const sha256 = restored.get(path);
      if (sha256 === undefined) {
        return source.singleFile(specId, path, budget);
      }

      const bytes =
        sha256 === null ? undefined : (await read(path, AGENT_DIRTY_FILE_BYTES_MAX))?.length;
      if (sha256 === null || bytes === undefined) {
        return undefined;
      }

      return bytes > budget.remaining ? { path, bytes } : { path, bytes, sha256 };
    },
    async singleFileText(specId, path, sha256) {
      return restored.has(path)
        ? restored.get(path) === sha256
          ? (await read(path, AGENT_DIRTY_FILE_BYTES_MAX))?.toString('utf8')
          : undefined
        : source.singleFileText(specId, path, sha256);
    },
  };
}

/** Applies the restore in the start's section; returns what the new attempt inherits. */
export async function applyPendingRestore(
  dependencies: Pick<AgentAttemptDependencies, 'work'>,
  workspaceId: string,
  pending: PendingRestore,
): Promise<AgentInheritedWork> {
  return inSectionWithoutLease(dependencies.work!.home, workspaceId, async () => {
    const plan = await planRestore(pending.root, pending.base, pending.manifest, {
      index: pending.index,
    });
    await applyRestore(pending.root, pending.sha, pending.index, pending.manifest);

    return {
      fromAttemptId: pending.manifest.attemptId,
      disposition: pending.manifest.disposition,
      snapshot: pending.sha,
      tier: plan.tier,
      paths: pending.manifest.paths.map((entry) => ({ path: entry.path, sha256: entry.sha256 })),
    };
  });
}

/** Deletes the ref once an attempt recorded the restore (only while it still names the snapshot). */
export async function settleRestore(
  pending: Pick<PendingRestore, 'root' | 'ref' | 'sha'>,
): Promise<void> {
  await updateRefs(
    pending.root,
    [{ kind: 'delete', ref: pending.ref, sha: pending.sha }],
    'nevo: work restored',
  );
}

/**
 * What the brief of an attempt that inherited set-aside or discarded work says about it (ADR 0037): the attempt
 * that left it (its step, number, ending and agent from its journal, which a restore requires), the
 * tier and the files.
 */
export async function restoredWorkOf(
  dependencies: Pick<AgentAttemptDependencies, 'journal'>,
  inherited: AgentInheritedWork,
): Promise<RestoredWork> {
  const source = await dependencies.journal.read(inherited.fromAttemptId).catch(() => undefined);
  const actor = source?.proposal?.actor ?? source?.actor;
  const model = actor?.details.modelTitle ?? actor?.details.model;
  const agent = actor
    ? [actor.details.providerTitle ?? actor.details.provider, model].filter(Boolean).join(' · ')
    : undefined;

  return {
    fromAttemptId: inherited.fromAttemptId,
    disposition: inherited.disposition,
    ...(source ? { step: source.step, attempt: source.attempt } : {}),
    ended: source?.interruption !== undefined ? 'interrupted' : 'suspended',
    ...(agent ? { agent } : {}),
    snapshot: inherited.snapshot,
    tier: inherited.tier,
    files: inherited.paths.map((entry) =>
      entry.sha256 === null ? { path: entry.path, removed: true as const } : { path: entry.path },
    ),
  };
}
