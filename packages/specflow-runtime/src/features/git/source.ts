import type {
  CheckoutCommitInput,
  CheckoutCommitResult,
  CheckoutGitState,
  CommitChanges,
  CommitPatches,
  CommitPatchesRequest,
  RangeChanges,
  RangePatches,
  WorktreeChanges,
  WorktreePatches,
  WorktreePatchesRequest,
} from '@nevo/specflow-contracts/documents';
import {
  commitCheckoutFiles,
  readCheckoutGitState,
  readCheckoutSpecifications,
  readCommitChanges,
  readCommitPatches,
  readRangeChanges,
  readRangePatches,
  readWorktreeChanges,
  readWorktreePatches,
  runBranchRead,
  type AgentAttemptDependencies,
  type CheckoutGitDependencies,
  type CommitReadAccess,
  type SpecFlowEngine,
} from '@nevo/specflow-engine';

import { hiddenCommitPaths } from '../workspaces';

/** The state of the checkout before the route says what its caller may do with it. */
export type CheckoutStateRead =
  | Extract<CheckoutGitState, { git: 'off' }>
  | Omit<Extract<CheckoutGitState, { git: 'on' }>, 'canCommit' | 'canViewWorktree'>;

/**
 * What the Git routes ask: the Engine's checkout Git state, the owner's commit, and the changes of a
 * commit of the Specification readable under the caller's access.
 */
export interface CheckoutGitSource {
  state(specId: string): Promise<CheckoutStateRead>;
  /** The Specifications of the checkout of `specId`, itself included. */
  specifications(specId: string): Promise<readonly string[]>;
  /** `principal`: who commits (the authenticated subject), recorded in the commit's journal. */
  commit(
    specId: string,
    input: CheckoutCommitInput,
    principal: string,
  ): Promise<CheckoutCommitResult>;
  /**
   * The manifest of the commit `sha` compared with its first parent, when it is readable under
   * `access` (`CommitReadAccess`); a file the Session file viewer's exclusions name on either path
   * is listed hidden.
   */
  commitChanges(specId: string, sha: string, access: CommitReadAccess): Promise<CommitChanges>;
  /** The patches of a batch of the commit's files; a hidden file's is `missing`. */
  commitPatches(
    specId: string,
    sha: string,
    request: CommitPatchesRequest,
    access: CommitReadAccess,
  ): Promise<CommitPatches>;
  /**
   * The manifest of the range `base`..`head` of the branch against its integration branch (#428
   * B4), when it is readable under `access`; hidden files as for a commit.
   */
  rangeChanges(
    specId: string,
    base: string,
    head: string,
    access: CommitReadAccess,
  ): Promise<RangeChanges>;
  /** The patches of a batch of the range's files; a hidden file's is `missing`. */
  rangePatches(
    specId: string,
    base: string,
    head: string,
    request: CommitPatchesRequest,
    access: CommitReadAccess,
  ): Promise<RangePatches>;
  /** The manifest of the uncommitted files; hidden files as for a commit. */
  worktreeChanges(specId: string): Promise<WorktreeChanges>;
  /** The patches of a batch of the uncommitted files; a hidden file's is `missing`. */
  worktreePatches(specId: string, request: WorktreePatchesRequest): Promise<WorktreePatches>;
}

/** Who holds a checkout, as agent execution tells it (absent: the execution claim alone decides). */
export type CheckoutAgentSource = NonNullable<CheckoutGitDependencies['agent']>;

/** The production source over an opened Engine and its agent attempt operations. */
export function createEngineCheckoutGitSource(
  engine: SpecFlowEngine,
  openAttempts: () => Promise<AgentAttemptDependencies>,
  agent?: CheckoutAgentSource,
): CheckoutGitSource {
  return {
    async state(specId) {
      // One read: whoever opens the workflow in it, the definitions are loaded once.
      const state = await runBranchRead(async () => {
        const { workflow, journal } = await openAttempts();

        return readCheckoutGitState(
          engine,
          { workflow, journal, ...(agent ? { agent } : {}) },
          specId,
        );
      });

      if (state.git === 'off') {
        return state;
      }

      const { uncommittedDecisions, ...rest } = state;

      return {
        ...rest,
        files: state.files.map((file) => ({ ...file })),
        attempts: state.attempts.map((attempt) => ({ ...attempt, paths: [...attempt.paths] })),
        ...(uncommittedDecisions ? { uncommittedDecisions: [...uncommittedDecisions] } : {}),
      };
    },
    specifications: (specId) => readCheckoutSpecifications(engine, specId),
    async commit(specId, input, principal) {
      const result = await commitCheckoutFiles(engine, await openAttempts(), {
        specId,
        operationId: input.operationId,
        paths: input.paths,
        revision: input.revision,
        principal,
        ...(input.message !== undefined ? { message: input.message } : {}),
      });

      return {
        operationId: result.operationId,
        commit: result.commit,
        paths: [...result.paths],
        released: [...result.released],
      };
    },
    async commitChanges(specId, sha, access) {
      return readCommitChanges(
        engine,
        await openAttempts(),
        specId,
        sha,
        hiddenCommitPaths,
        access,
      );
    },
    async commitPatches(specId, sha, request, access) {
      return readCommitPatches(
        engine,
        await openAttempts(),
        specId,
        sha,
        request,
        hiddenCommitPaths,
        access,
      );
    },
    async rangeChanges(specId, base, head, access) {
      return readRangeChanges(engine, specId, base, head, hiddenCommitPaths, access);
    },
    async rangePatches(specId, base, head, request, access) {
      return readRangePatches(engine, specId, base, head, request, hiddenCommitPaths, access);
    },
    async worktreeChanges(specId) {
      return readWorktreeChanges(engine, specId, hiddenCommitPaths);
    },
    async worktreePatches(specId, request) {
      return readWorktreePatches(engine, specId, request, hiddenCommitPaths);
    },
  };
}
