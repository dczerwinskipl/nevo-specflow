import type { SpecFlowEngine } from '../../../application';
import { readWorkspaceRegistry } from '../../../project/workspace/registry/registry';
import { readProjectGitPolicy } from '../../../version-control/worktrees/config';
import { WorkflowError } from '../../errors';
import type { PostActionResult } from '../../operations/post-actions';
import {
  agentPostActionRunId,
  type AgentAttemptJournal,
  type AgentPostActionRecord,
  type SecuredWorkDisposition,
} from '../journal/model';
import {
  buildWorkSnapshot,
  cleanWorkPaths,
  createRef,
  preflightWorkSnapshot,
  readRef,
  readSnapshotCommit,
} from './git';
import { withCheckoutLease } from './lease';
import { manifestSubjectOf, parseSnapshotMessage, type WorkSnapshotManifest } from './manifest';
import { securedRefState, workRefName } from './refs';

const ACTION = 'work-snapshot';

/**
 * The root of the registered checkout `workspaceId` while Git is on; `undefined` otherwise (no
 * work operation runs without Git).
 */
export async function workCheckoutRoot(
  engine: SpecFlowEngine,
  workspaceId: string,
): Promise<string | undefined> {
  if (!(await readProjectGitPolicy(engine.context)).policy.enabled) {
    return undefined;
  }

  return (await readWorkspaceRegistry(engine.context)).workspaces.find(
    (entry) => entry.workspaceId === workspaceId,
  )?.root;
}

/** The ref the attempt's work is secured on with `disposition` (set aside or discarded). */
export function securedRefOf(
  journal: AgentAttemptJournal,
  disposition: SecuredWorkDisposition,
): string {
  return workRefName(securedRefState(disposition), {
    specId: journal.subject.specId,
    subject: journal.subject,
    attemptId: journal.operationId,
  });
}

/** The manifest of the ref's snapshot commit, refused corrupt when it is not this attempt's. */
export async function readOwnSnapshot(
  root: string,
  sha: string,
  attemptId: string,
): Promise<{
  readonly manifest: WorkSnapshotManifest;
  readonly base: string;
  readonly index: string;
}> {
  const commit = await readSnapshotCommit(root, sha);
  const manifest = parseSnapshotMessage(commit.message);
  if (manifest?.attemptId !== attemptId || commit.parents.length !== 2) {
    throw new WorkflowError(
      'WORKFLOW_STATE_CORRUPT',
      `The secured work ${sha} is not the work of the attempt ${attemptId}; the operator must inspect its ref.`,
    );
  }

  return { manifest, base: commit.parents[0]!, index: commit.parents[1]! };
}

/**
 * The `work-snapshot` post action of a set-aside or a discard (ADR 0037), under the checkout's lease:
 *
 * 1. the declared files are checked (they still have the content they were judged with, and Git can
 *    secure them exactly, `preflightWorkSnapshot`); nothing is written on a refusal;
 * 2. the snapshot commit is built (objects only) and published on the attempt's private ref, create
 *    only; the ref is read back before anything else;
 * 3. the files are cleaned back to the base (`cleanWorkPaths`) and verified clean.
 *
 * A run repeated after a crash finds the ref and goes on from step 3, which skips files already
 * clean. A failure is reported, never thrown; the files stay held until the action is `done`.
 */
export async function runWorkSnapshot(
  engine: SpecFlowEngine,
  journal: AgentAttemptJournal,
  action: AgentPostActionRecord,
): Promise<readonly PostActionResult[]> {
  try {
    const root = await workCheckoutRoot(engine, journal.workspaceId);
    if (root === undefined || action.snapshot === undefined) {
      throw new WorkflowError(
        'WORKFLOW_STATE_CORRUPT',
        'The work of the attempt cannot be secured: Git is off or its checkout is not registered.',
      );
    }

    const ref = securedRefOf(journal, action.snapshot.disposition);

    return await withCheckoutLease(
      engine.context,
      journal.workspaceId,
      agentPostActionRunId(action),
      async () => {
        let sha = await readRef(root, ref);
        let secured;
        if (sha !== undefined) {
          const own = await readOwnSnapshot(root, sha, journal.operationId);
          secured = { manifest: own.manifest, base: own.base };
        } else {
          const kept = await preflightWorkSnapshot(root, action.declared ?? []);
          if (kept.length === 0) {
            return [{ action: ACTION, status: 'completed' as const }];
          }

          const built = await buildWorkSnapshot(
            root,
            {
              version: 1,
              disposition: action.snapshot!.disposition,
              specId: journal.subject.specId,
              subject: manifestSubjectOf(journal.subject),
              step: journal.step,
              stepTitle: action.stepTitle,
              attempt: journal.attempt,
              attemptId: journal.operationId,
              ended: journal.interruption !== undefined ? 'interrupted' : 'suspended',
              at: action.snapshot!.at,
            },
            kept,
          );
          await createRef(
            root,
            ref,
            built.sha,
            `nevo: ${action.snapshot!.disposition} work of ${journal.operationId}`,
          );
          sha = built.sha;
          secured = { manifest: built.manifest, base: built.base };
        }

        await cleanWorkPaths(root, secured.base, secured.manifest.paths);

        return [
          {
            action: ACTION,
            status: 'completed' as const,
            snapshot: { sha, base: secured.base, files: secured.manifest.paths.length },
          },
        ];
      },
    );
  } catch (error) {
    const code =
      error instanceof Error && 'code' in error && typeof error.code === 'string'
        ? error.code
        : 'POST_ACTION_FAILED';

    return [
      {
        action: ACTION,
        status: 'failed',
        code,
        message: error instanceof Error ? error.message : "The agent's work could not be secured.",
      },
    ];
  }
}
