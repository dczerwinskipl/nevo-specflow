import type { SpecFlowEngine } from '../../application';
import {
  manualCommit,
  recoverManualCommitOperation,
  type ManualCommitCommandOptions,
  type ManualCommitCommandResult,
} from '../../specs/documents/manual-commit';
import {
  closureOf,
  closureUnprovableError,
  findManualCommitJournal,
  manualCommitError,
  readSnapshot,
} from '../../specs/manual-commit';
import type { DeclaredCommitPath } from '../../specs/manual-commit';
import { mintOwnerCommitAuthority } from '../../specs/uncommitted/attempts';
import { pruneUncommitted } from '../../specs/uncommitted/prune';
import type { AgentAttemptDependencies } from '../agent/dependencies';
import { exclusiveOfPostActions } from '../agent/finalize/post-actions';
import {
  recordOwnerCommitIntent,
  recoverOwnerCommits,
  settleOwnerCommits,
} from '../agent/owner/owner-commit';
import { readCheckoutGitFacts, type CheckoutFile } from './state';

export interface CheckoutCommitInput {
  readonly specId: string;
  /** The idempotency key: the same id replays the same commit. */
  readonly operationId: string;
  /** Checkout-relative paths of uncommitted files the owner chose. */
  readonly paths: readonly string[];
  /** The `revision` of the Git state the owner chose them from. */
  readonly revision: string;
  /** The owner's message (the scope's default message when absent). */
  readonly message?: string;
  /** Who commits (the authenticated principal), recorded in the commit's journal. */
  readonly principal: string;
}

export interface CheckoutCommitResult extends ManualCommitCommandResult {
  /** The failed attempts whose work this commit completed: their Confirm and Reject continue. */
  readonly released: readonly string[];
}

/** A file SpecFlow is still saving is refused as the queue's (`unavailable-queue`), not as locked. */
const LOCKED_REASON: Record<
  Exclude<NonNullable<CheckoutFile['locked']>, 'document-save-pending'>,
  string
> = {
  'other-owner': "another Specification's or the definitions' to commit",
  oversize: 'too large for SpecFlow to verify',
  folder: 'a nested repository',
  symlink: 'a symbolic link (commit it with Git)',
  'attempt-commit-pending': "an agent attempt's work whose own commit is about to run",
  'held-suspension': "an agent attempt's work that waits for your decision on its suspension",
  'document-commit-failed': 'its document commit failed; retry that commit in Documents',
};

/**
 * The owner's commit of chosen uncommitted files of a Specification's checkout (ADR 0029): what
 * SpecFlow saved, what changed outside SpecFlow, and a failed or taken-over agent attempt's work,
 * in one commit under the configured Git identity. It is the manual commit (ADR 0018 decision 8:
 * its lease, claims, journal, admission, verification and prune) with what the owner chose:
 *
 * - the files are judged against the Git state the owner looked at (`revision`, else
 *   `MANUAL_COMMIT_STALE`); a path that is not uncommitted, or locked, refuses the whole request
 *   (`MANUAL_COMMIT_SUBSET_INVALID`), and so does a group of files saved together that is split
 *   (`closure-unprovable` when SpecFlow cannot tell the groups apart: then only all saved files go);
 * - a file whose save still waits in the queue refuses (`MANUAL_COMMIT_UNAVAILABLE`), whatever its
 *   kind;
 * - a file SpecFlow saved and nobody edited since goes as its ledger entry; any other file goes with
 *   the content it has now (an edited saved file is adopted: its stale entry is pruned after), so an
 *   edit made between the read and the commit refuses it (`MANUAL_COMMIT_CONFLICT`);
 * - the queue must be at rest and the checkout free of a Close, a Create and an agent Turn, exactly
 *   as for every manual commit;
 * - a failed attempt commit's hold does not refuse it (the owner commits that work in its place):
 *   the attempt records the commit, and once none of its work is uncommitted its commit is `done`
 *   by the owner, which releases its hold. A pending attempt commit still refuses it.
 */
export async function commitCheckoutFiles(
  engine: SpecFlowEngine,
  dependencies: AgentAttemptDependencies,
  input: CheckoutCommitInput,
  options: Pick<ManualCommitCommandOptions, 'deps' | 'queue'> = {},
): Promise<CheckoutCommitResult> {
  // The same operation id again: the stored result (or the roll-forward of an interrupted one),
  // only for the same request (the same files, by the same principal).
  const known = await findManualCommitJournal(engine.context, input.operationId);
  if (known !== undefined) {
    const snapshot = (await readSnapshot(engine.context, known)).map((entry) => entry.path);
    const wanted = new Set(input.paths);
    if (
      known.principal !== input.principal ||
      snapshot.length !== wanted.size ||
      !snapshot.every((path) => wanted.has(path))
    ) {
      throw manualCommitError(
        'operation-conflict',
        'This operation id was used for a different request.',
      );
    }

    const replayed = await recoverManualCommitOperation(
      engine,
      input.operationId,
      'resume',
      options,
    );
    // A crash may have left the record of a failed attempt's commit unresolved: settle it now.
    const released = await recoverOwnerCommits(dependencies);

    return { ...replayed, replayed: true, released };
  }

  const facts = await readCheckoutGitFacts(engine, dependencies, input.specId);
  if ('git' in facts) {
    throw manualCommitError(
      'unavailable-git-disabled',
      'Git is disabled: nothing can be committed.',
    );
  }

  const { state } = facts;
  if (state.incompleteCause !== undefined) {
    throw manualCommitError(
      'commit-blocked',
      'SpecFlow cannot tell the uncommitted files of this checkout apart; commit them with Git.',
      { blockedBy: 'checkout-unreadable' },
    );
  }

  if (input.revision !== state.revision) {
    throw manualCommitError('stale', 'The uncommitted files changed; review them again.');
  }

  const wanted = [...new Set(input.paths)].sort();
  const byPath = new Map(state.files.map((file) => [file.path, file]));
  const plan = planOf(wanted, byPath, facts);
  const { failedAttempts } = plan;

  return exclusiveOfPostActions(failedAttempts, async () => {
    for (const attemptId of failedAttempts) {
      await recordOwnerCommitIntent(
        dependencies,
        attemptId,
        input.operationId,
        wanted.filter((path) => byPath.get(path)?.attemptId === attemptId),
      );
    }

    const released = new Set<string>();
    let result: ManualCommitCommandResult;
    try {
      result = await manualCommit(
        engine,
        {
          operationId: input.operationId,
          scope: 'specification',
          specId: input.specId,
          ...(input.message !== undefined ? { message: input.message } : {}),
          paths: plan.ledger,
          declared: plan.declared,
          adoptEdited: true,
          principal: input.principal,
        },
        { ...options, ownerCommit: mintOwnerCommitAuthority(failedAttempts) },
      );
    } finally {
      // A refusal took nothing: each intent resolves against the commit's journal (failed or absent).
      for (const attemptId of failedAttempts) {
        if (await settleOwnerCommits(dependencies, attemptId).catch(() => false)) {
          released.add(attemptId);
        }
      }
    }

    // An adopted (edited) saved file now equals HEAD: its stale ledger entry goes.
    await pruneUncommitted(engine, { workspaceId: facts.workspaceId }).catch(() => undefined);
    for (const attemptId of failedAttempts) {
      if (await settleOwnerCommits(dependencies, attemptId)) {
        released.add(attemptId);
      }
    }

    return { ...result, released: [...released].sort() };
  });
}

interface CommitPlan {
  readonly ledger: readonly string[];
  readonly declared: readonly DeclaredCommitPath[];
  readonly failedAttempts: readonly string[];
}

/** What the chosen files are committed as (see {@link commitCheckoutFiles}). */
function planOf(
  wanted: readonly string[],
  byPath: ReadonlyMap<string, CheckoutFile>,
  facts: Exclude<Awaited<ReturnType<typeof readCheckoutGitFacts>>, { git: 'off' }>,
): CommitPlan {
  if (wanted.length === 0) {
    throw manualCommitError('subset-invalid', 'Choose at least one file to commit.', {
      cause: 'paths-empty',
    });
  }

  const unknown = wanted.filter((path) => !byPath.has(path));
  if (unknown.length > 0) {
    throw manualCommitError('subset-invalid', 'Some files are not uncommitted any more.', {
      cause: 'path-not-uncommitted',
      paths: unknown,
    });
  }

  const locked = wanted.flatMap((path) => {
    const reason = byPath.get(path)?.locked;

    return reason === undefined || reason === 'document-save-pending' ? [] : [{ path, reason }];
  });
  if (locked.length > 0) {
    const { reason } = locked[0]!;
    const paths = locked.map((entry) => entry.path);

    throw manualCommitError(
      'subset-invalid',
      `SpecFlow does not commit ${paths.join(', ')} here: ${LOCKED_REASON[reason]}.`,
      { cause: `locked-${reason}`, paths },
    );
  }

  const chosen = new Set(wanted);
  const groups = new Set(wanted.flatMap((path) => byPath.get(path)?.group ?? []));
  const split = [...byPath.values()]
    .filter((file) => file.group !== undefined && groups.has(file.group) && !chosen.has(file.path))
    .map((file) => file.path);
  if (split.length > 0) {
    const closure = closureOf(
      [...facts.ledger.values()],
      wanted.filter((path) => facts.ledger.has(path)),
    );
    if (!closure.ok) {
      throw closureUnprovableError(closure.truncated, 'specification');
    }

    throw manualCommitError(
      'subset-invalid',
      'Files saved together are committed together; choose all of them.',
      {
        cause: 'closure-incomplete',
        paths: [...new Set([...wanted, ...split])].sort(),
      },
    );
  }

  const ledger: string[] = [];
  const declared: DeclaredCommitPath[] = [];
  for (const path of wanted) {
    const fact = facts.dirty.get(path)!;
    const entry = facts.ledger.get(path);
    if (fact.engine?.some((write) => write.source === 'journal') === true) {
      // A save of it still waits in the queue, whatever its kind (a saved file, an attempt's work,
      // one edited outside): it is a ledger entry once the queue settles.
      throw manualCommitError(
        'unavailable-queue',
        'SpecFlow is still saving some of these files; try again in a moment.',
        { paths: [path] },
      );
    } else if (entry?.postSha256 === fact.sha256) {
      ledger.push(path);
    } else {
      declared.push({ path, sha256: fact.sha256 });
    }
  }

  const failedAttempts = [
    ...new Set(
      facts.holds
        .filter(
          (hold) =>
            hold.wait.reason === 'attempt-commit-failed' &&
            hold.paths.some((path) => chosen.has(path)),
        )
        .map((hold) => hold.wait.attemptId),
    ),
  ].sort();

  return { ledger, declared, failedAttempts };
}
