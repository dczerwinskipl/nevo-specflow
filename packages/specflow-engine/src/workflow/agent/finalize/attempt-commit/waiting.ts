import type { SpecFlowEngine } from '../../../../application';
import { readWorkspaceRegistry } from '../../../../project/workspace/registry/registry';
import { unfinishedGitOperationOf } from '../../../../specs/coordination/git-operation';
import { readLedgerRecord } from '../../../../specs/durable';
import { readWorkingContents } from '../../../../specs/manual-commit';
import { manualCommitError } from '../../../../specs/manual-commit/errors';
import { declaredEdited } from '../../../../specs/manual-commit/selection';
import { openVersionControl } from '../../../../version-control';
import type { CommitPort } from '../../../../version-control/commits/port';
import {
  AGENT_DIRTY_PATHS_MAX,
  type AgentAttemptJournal,
  type AgentPostActionRecord,
  type AgentWaitedCommit,
} from '../../journal/model';
import { attemptInvocations, selectAttemptLedgerEntries } from './selection';

/**
 * What the attempt commit `action` commits, while an unfinished Git operation in its checkout makes it
 * wait (ADR 0047); `undefined` when it can run. Also `undefined` when this cannot be recorded: the
 * commit then runs, Git refuses it, and the failure waits for the owner.
 */
export async function waitedCommitOf(
  engine: SpecFlowEngine,
  journal: AgentAttemptJournal,
  action: AgentPostActionRecord,
): Promise<AgentWaitedCommit | undefined> {
  if (action.kind !== 'attempt-commit') {
    return undefined;
  }

  try {
    const { workspaceId } = journal;
    const workspace = (await readWorkspaceRegistry(engine.context)).workspaces.find(
      (entry) => entry.workspaceId === workspaceId,
    );
    const operation = workspace && (await unfinishedGitOperationOf(engine.context, workspace));
    if (!workspace || !operation) {
      return undefined;
    }

    if (action.waited !== undefined) {
      return action.waited;
    }

    const { commits } = openVersionControl(engine);
    const head = await commits.head(workspace.root);
    const record = await readLedgerRecord(engine.context, workspaceId, {
      kind: 'specification',
      id: journal.subject.specId,
    });
    const entries = record?.entries ?? [];
    const ours = new Set(selectAttemptLedgerEntries(entries, attemptInvocations(journal)).paths);
    if (head === undefined || ours.size > AGENT_DIRTY_PATHS_MAX) {
      return undefined;
    }

    return {
      // A rebase detaches HEAD; it names the branch it ends on.
      branch: operation.branch ?? (await commits.currentBranch(workspace.root)),
      head,
      saved: entries
        .filter((entry) => ours.has(entry.path))
        .map((entry) => ({ path: entry.path, sha256: entry.postSha256 })),
    };
  } catch {
    return undefined;
  }
}

/**
 * Whether the commit that waited still is the same one and has something left to commit; `selected` is
 * the attempt's part of the ledger now. It is refused, naming the files, when one of them no longer has
 * the recorded content, or HEAD has another version of it than when the commit began to wait: the
 * commit would undo what the operation brought in. Files that all equal HEAD end the owner's own retry
 * (`false`), who may have committed them with a change of theirs; SpecFlow never decides that alone.
 */
export async function stillToCommit(
  commits: Pick<CommitPort, 'currentBranch' | 'pathFacts'>,
  root: string,
  { waited, declared = [], state }: AgentPostActionRecord,
  selected: readonly string[],
): Promise<boolean> {
  if (waited === undefined) {
    return true;
  }

  if ((await commits.currentBranch(root)) !== waited.branch) {
    throw manualCommitError(
      'branch-changed',
      'The checkout is on another branch than the one the agent finished on.',
    );
  }

  const files = [...waited.saved, ...declared];
  const paths = [...new Set([...files.map((entry) => entry.path), ...selected])];
  const before = new Map(
    (await commits.pathFacts(root, paths, waited.head)).map((fact) => [fact.path, fact.head]),
  );
  const now = await commits.pathFacts(root, paths);
  const changed = new Set([
    ...declaredEdited(files, await readWorkingContents(root, paths)),
    ...now
      .filter((fact) => fact.head !== before.get(fact.path) && fact.head !== fact.working)
      .map((fact) => fact.path),
  ]);
  if (changed.size === 0) {
    return true;
  }

  // Only the owner's retry runs an action that failed.
  if (state === 'failed' && now.every((fact) => fact.working === fact.head)) {
    return false;
  }

  throw manualCommitError(
    'conflict',
    "The agent's files are no longer as they were when the step ended; review them first.",
    { paths: [...changed].sort() },
  );
}
