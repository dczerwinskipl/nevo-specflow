import type {
  Action,
  ActionReason,
  DocumentOperationStatus,
  DocumentRecoverMode,
  DocumentTree,
} from '@nevo/specflow-contracts/documents';
import type { OperationListItem } from '../../../shared/operations/operationList';

/**
 * A document operation of the Specification whose commit failed or needs recovery, as the operation
 * list reports it (`GET /api/specs/document-operations`), with the documents the tree marks for it.
 * An operation the tree marks nothing for (a delete, a rename) has no documents. Pure.
 */
export interface FailedCommit {
  readonly operationId: string;
  readonly recoveryRequired: boolean;
  /** Why the commit failed (open kebab-case, `CommitInfo.reason`), from the tree's marker. */
  readonly reason?: string;
  readonly documents: readonly { readonly id: string; readonly path: string }[];
}

const FAILED_STATUSES: ReadonlySet<string> = new Set(['failed', 'recovery-required']);

/**
 * The failed commits of a Specification: every `document-change` row of the operation list that is
 * this Specification's and failed or needs recovery, with the tree's documents whose commit marker
 * names it (sorted by path). Ordered by their first document's path; an operation without one last,
 * in the list's order. A manual commit is not a document commit (it is recovered with the CLI).
 */
export function failedCommitsOf(
  specId: string,
  operations: readonly Pick<OperationListItem, 'operationId' | 'kind' | 'status' | 'subject'>[],
  tree: Pick<DocumentTree, 'documents'>,
): FailedCommit[] {
  const sorted = [...tree.documents].sort((left, right) => left.path.localeCompare(right.path));
  const commits = operations
    .filter(
      (row) =>
        row.kind === 'document-change' &&
        row.subject?.specId === specId &&
        FAILED_STATUSES.has(row.status),
    )
    .map((row): FailedCommit => {
      const marked = sorted.filter((document) => document.commit?.operationId === row.operationId);
      const reason = marked.find((document) => document.commit?.reason !== undefined)?.commit
        ?.reason;

      return {
        operationId: row.operationId,
        recoveryRequired:
          row.status === 'recovery-required' ||
          marked.some((document) => document.commit?.recoveryRequired === true),
        ...(reason !== undefined ? { reason } : {}),
        documents: marked.map((document) => ({ id: document.id, path: document.path })),
      };
    });
  const firstPath = (commit: FailedCommit) => commit.documents[0]?.path;

  return [
    ...commits
      .filter((commit) => firstPath(commit) !== undefined)
      .sort((left, right) => firstPath(left)!.localeCompare(firstPath(right)!)),
    ...commits.filter((commit) => firstPath(commit) === undefined),
  ];
}

/**
 * One entry per commit: the operations of one commit batch share it (a retry or an abandon acts on
 * the whole batch), so an operation another entry's batch already names joins that entry. `members`
 * is the batch of an operation once its status is read.
 */
export function failedCommitsByBatch(
  commits: readonly FailedCommit[],
  members: (operationId: string) => readonly string[] | undefined,
): FailedCommit[] {
  const result: FailedCommit[] = [];
  for (const commit of commits) {
    const owner = result.find((entry) => members(entry.operationId)?.includes(commit.operationId));
    if (!owner) {
      result.push(commit);
      continue;
    }

    result[result.indexOf(owner)] = {
      ...owner,
      recoveryRequired: owner.recoveryRequired || commit.recoveryRequired,
      documents: [...owner.documents, ...commit.documents],
    };
  }

  return result;
}

/** What a person can do with a failed commit: the Engine's `retry`, `abandon` and `recover` modes. */
export type CommitCommandId = 'retry' | 'resume' | 'adopt' | 'abandon';

export interface CommitCommand {
  readonly id: CommitCommandId;
  readonly available: boolean;
  /** Why an unavailable command cannot run, when the status says (`not-permitted`). */
  readonly reason?: ActionReason;
  /** `abandon` of an operation that needs recovery is `recover --abandon`, otherwise `abandon`. */
  readonly recoverMode?: DocumentRecoverMode;
}

export interface CommitCommands {
  /** The one button the state leads with; never an unavailable one. */
  readonly primary?: CommitCommand;
  /** The other commands of the state, for the `⋯` menu (the primary is not repeated). */
  readonly menu: readonly CommitCommand[];
  /**
   * An interrupted write (`recover` unavailable for `operator-takeover`): nothing here resolves it;
   * the same save replays it, or the operator takes the queue over with the CLI.
   */
  readonly operatorTakeover?: boolean;
}

const command = (
  id: CommitCommandId,
  action: Action,
  recoverMode?: DocumentRecoverMode,
): CommitCommand => ({
  id,
  available: action.available,
  ...(action.reason !== undefined ? { reason: action.reason } : {}),
  ...(recoverMode !== undefined ? { recoverMode } : {}),
});

/**
 * The commands of a failed commit, exactly as the status's `actions` allow them (the Engine's rules,
 * with the caller's permission folded in by the Runtime): a failed commit is retried or abandoned; one
 * that needs recovery is resumed, adopted or abandoned through `recover`. A state whose actions are
 * all refused only for the caller's permission still lists them, unavailable with that reason; an
 * unavailable command without a reason is left out. A state with nothing to do (the operation moved
 * on) has no commands; an interrupted write has none either and says so (`operatorTakeover`).
 */
export function commitCommands(status: DocumentOperationStatus | undefined): CommitCommands {
  const actions = status?.actions;
  if (!actions) {
    return { menu: [] };
  }

  const recover = actions.recover;
  if (recover.reason === 'operator-takeover') {
    return { menu: [], operatorTakeover: true };
  }

  const commands =
    recover.available || recover.reason === 'not-permitted'
      ? [
          command('resume', recover, 'resume'),
          command('adopt', recover, 'adopt'),
          command('abandon', recover, 'abandon'),
        ]
      : actions.retry.available ||
          actions.abandon.available ||
          actions.retry.reason === 'not-permitted' ||
          actions.abandon.reason === 'not-permitted'
        ? [command('retry', actions.retry), command('abandon', actions.abandon)]
        : [];
  // Abandon is destructive: it never leads, it waits in the menu behind its confirmation.
  const primary = commands.find((entry) => entry.available && entry.id !== 'abandon');
  // An unavailable command is shown only with its reason (the item's second line); without one it
  // is left out, never a disabled item that does not say why.
  const shown = commands.filter((entry) => entry !== primary && (entry.available || entry.reason));

  return { ...(primary ? { primary } : {}), menu: shown };
}

/** How many other operations share the commit an abandon ends (they are abandoned with it). */
export function sharedOperations(status: DocumentOperationStatus | undefined): number {
  if (!status) {
    return 0;
  }

  return Math.max(
    0,
    (status.batchMembers?.length ?? 1) - 1,
    status.batchMembers === undefined ? (status.commit.coalescedWith ?? 0) : 0,
  );
}
