import type { SpecFlowEngine } from '../../../../application';
import { mintAttemptCommitAuthority } from '../../../../specs/uncommitted/attempts';
import { openVersionControl } from '../../../../version-control';
import type { PostActionResult } from '../../../operations/post-actions';
import {
  agentPostActionRunId,
  isSecuredWorkDisposition,
  workSnapshotOf,
  type AgentAttemptJournal,
  type AgentPostActionRecord,
} from '../../journal/model';
import type { AgentPostActionRunner } from '../ports';
import { runWorkSnapshot } from '../../work-snapshot/runner';
import { attemptCommitMessage, type WorkInProgressCommit } from './message';
import { attemptInvocations, unhashedDeclared } from './selection';
import { stillToCommit, waitedCommitOf } from './waiting';
import {
  TurnsCommitRefusal,
  commitTurnsWork,
  named,
  turnsCommitFailure,
  type TurnsCommitOptions,
  type TurnsCommitResult,
} from './turns-commit';

const ACTION = 'attempt-commit';

export type AttemptCommitOptions = TurnsCommitOptions;

/**
 * The attempt's one Engine-owned commit (D15), made through the manual commit (ADR 0018: its lease,
 * claims, journal, verification and prune) on the branch the checkout is on, whatever the documents
 * commit policy says. It holds exactly:
 *
 * - the ledger entries of the Specification that only the attempt's Turns made (their durable
 *   authors, `ledgerAuthorsOf`: documents, Tasks, execution state; the start is its first Turn's),
 * - the declared paths, each only while its content is the hash recorded when the step state was
 *   published.
 *
 * An entry the attempt never touched stays out, another author's included. An entry the attempt
 * changed together with someone else (`ATTEMPT_COMMIT_MIXED_AUTHORS`; unreachable through SpecFlow's
 * own actions: an agent's write never builds on another author's uncommitted change, and while the
 * attempt's commit waits every workflow write of the Specification and every other document write to
 * a path the commit takes are refused), a declared path that was
 * never hashed (`ATTEMPT_COMMIT_UNATTRIBUTABLE`) or a path whose content changed since
 * (`MANUAL_COMMIT_CONFLICT`) refuses the whole commit, naming it: nothing is committed. With
 * automatic commits on, the document queue of the Specification is drained first (the manual
 * commit's admission). Never inside a lock section.
 *
 * Its operation is the post action's run id. A run repeated after a crash (the run not recorded)
 * finds that manual commit and completes or replays it from its own journal, never from the ledger
 * it may already have pruned; a retry after a recorded run is a new operation. A failure is
 * reported, never thrown. A commit that waited for a Git operation (ADR 0047) is made only while it
 * still is the one that began to wait (`stillToCommit`).
 */
export async function commitAgentAttempt(
  engine: SpecFlowEngine,
  journal: AgentAttemptJournal,
  action: AgentPostActionRecord,
  options: AttemptCommitOptions = {},
): Promise<readonly PostActionResult[]> {
  try {
    const { specId } = journal.subject;
    const declared = action.declared ?? [];

    return completed(
      await commitTurnsWork(
        engine,
        {
          operationId: agentPostActionRunId(action),
          specId,
          workspaceId: journal.workspaceId,
          invocations: attemptInvocations(journal),
          declared,
          mixedHint:
            "While an attempt's commit waits SpecFlow refuses every change of its files but the " +
            "agent's own, so these files were changed some other way.",
          assertReady: async (root, paths) => {
            assertAttemptReady(journal, action);

            return action.waited === undefined
              ? true
              : stillToCommit(openVersionControl(engine).commits, root, action, paths);
          },
          message: (slug) =>
            attemptCommitMessage(journal, action.stepTitle, slug, wipOf(journal, action)),
        },
        // The one commit exempt from this attempt's hold of its paths: its own.
        { ...options, attemptCommit: mintAttemptCommitAuthority(journal.operationId) },
      ),
    );
  } catch (error) {
    return [{ action: ACTION, status: 'failed', ...turnsCommitFailure(error) }];
  }
}

/** What of the attempt itself keeps its commit from being made. */
function assertAttemptReady(journal: AgentAttemptJournal, action: AgentPostActionRecord): void {
  const unhashed = unhashedDeclared(action.declared ?? []);
  if (unhashed.length > 0) {
    throw new TurnsCommitRefusal(
      'ATTEMPT_COMMIT_UNATTRIBUTABLE',
      `SpecFlow cannot prove these files are the agent's: ${named(unhashed)}. ` +
        'Commit them with Git yourself.',
    );
  }

  // A set-aside's or discard's snapshot runs first; its commit never runs before the work is
  // secured and clean.
  const marker = action.interrupted?.work ?? action.suspended?.work;
  const snapshot = journal.postActions?.find((entry) => entry.kind === 'work-snapshot');
  if (isSecuredWorkDisposition(marker) && snapshot?.state !== 'done') {
    throw new TurnsCommitRefusal(
      'WORKFLOW_STATE_CORRUPT',
      "The agent's set-aside or secured work is not secured yet; its commit waits for that.",
    );
  }
}

/** How a work-in-progress commit came to be, with the snapshot of secured work it names. */
function wipOf(
  journal: AgentAttemptJournal,
  action: AgentPostActionRecord,
): WorkInProgressCommit | undefined {
  const marker =
    action.interrupted !== undefined
      ? { outcome: 'interrupted' as const, ...action.interrupted }
      : action.suspended !== undefined
        ? { outcome: 'suspended' as const, ...action.suspended }
        : undefined;
  const snapshot = isSecuredWorkDisposition(marker?.work)
    ? workSnapshotOf(journal)?.sha
    : undefined;

  return marker === undefined ? undefined : { ...marker, ...(snapshot ? { snapshot } : {}) };
}

function completed(result: TurnsCommitResult): readonly PostActionResult[] {
  if (result.kind === 'skipped') {
    return [{ action: ACTION, status: 'skipped', reason: result.reason }];
  }

  return [
    {
      action: ACTION,
      status: 'completed',
      ...(result.commit.state === 'committed' || result.paths.length > 0
        ? {
            commit: {
              ...(result.commit.state === 'committed' ? { sha: result.commit.sha } : {}),
              paths: result.paths,
            },
          }
        : {}),
    },
  ];
}

/**
 * The post-action runner of an opened Engine, by the action's kind: the snapshot of secured work
 * (ADR 0037) and the attempt commit.
 */
export function attemptCommitRunner(
  engine: SpecFlowEngine,
  options: AttemptCommitOptions = {},
): AgentPostActionRunner {
  return {
    run(journal, action) {
      if (
        journal.proposal?.state !== 'finalized' &&
        journal.interruption?.state !== 'interrupted'
      ) {
        return Promise.resolve([]);
      }

      return action.kind === 'work-snapshot'
        ? runWorkSnapshot(engine, journal, action)
        : commitAgentAttempt(engine, journal, action, options);
    },
    waits: (journal, action) => waitedCommitOf(engine, journal, action),
  };
}
