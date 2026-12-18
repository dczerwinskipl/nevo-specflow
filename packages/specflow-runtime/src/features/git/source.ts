import type {
  CheckoutCommitInput,
  CheckoutCommitResult,
  CheckoutGitState,
  CommitChanges,
  CommitPatches,
  CommitPatchesRequest,
} from '@nevo/specflow-contracts/documents';
import {
  commitCheckoutFiles,
  readCheckoutGitState,
  readCommitChanges,
  readCommitPatches,
  type AgentAttemptDependencies,
  type SpecFlowEngine,
} from '@nevo/specflow-engine';

import { hiddenCommitPaths } from './commit-changes/hidden-paths';

/**
 * What the Git routes ask: the Engine's checkout Git state, the owner's commit, and the changes of an
 * agent attempt commit of the Specification.
 */
export interface CheckoutGitSource {
  state(specId: string): Promise<CheckoutGitState>;
  /** `principal`: who commits (the authenticated subject), recorded in the commit's journal. */
  commit(
    specId: string,
    input: CheckoutCommitInput,
    principal: string,
  ): Promise<CheckoutCommitResult>;
  /**
   * The manifest of the attempt commit `sha` compared with its first parent; a file the Session
   * file viewer's exclusions name on either path is listed hidden.
   */
  commitChanges(specId: string, sha: string): Promise<CommitChanges>;
  /** The patches of a batch of the attempt commit's files; a hidden file's is `missing`. */
  commitPatches(specId: string, sha: string, request: CommitPatchesRequest): Promise<CommitPatches>;
}

/** The production source over an opened Engine and its agent attempt operations. */
export function createEngineCheckoutGitSource(
  engine: SpecFlowEngine,
  openAttempts: () => Promise<AgentAttemptDependencies>,
): CheckoutGitSource {
  return {
    async state(specId) {
      const state = await readCheckoutGitState(engine, await openAttempts(), specId);

      return state.git === 'off'
        ? state
        : {
            ...state,
            files: state.files.map((file) => ({ ...file })),
            attempts: state.attempts.map((attempt) => ({ ...attempt, paths: [...attempt.paths] })),
          };
    },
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
    async commitChanges(specId, sha) {
      return readCommitChanges(engine, await openAttempts(), specId, sha, hiddenCommitPaths);
    },
    async commitPatches(specId, sha, request) {
      return readCommitPatches(
        engine,
        await openAttempts(),
        specId,
        sha,
        request,
        hiddenCommitPaths,
      );
    },
  };
}
