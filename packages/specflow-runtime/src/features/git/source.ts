import type {
  CheckoutCommitInput,
  CheckoutCommitResult,
  CheckoutGitState,
} from '@nevo/specflow-contracts/documents';
import {
  commitCheckoutFiles,
  readCheckoutGitState,
  type AgentAttemptDependencies,
  type SpecFlowEngine,
} from '@nevo/specflow-engine';

/** What the Git routes ask: the Engine's checkout Git state and the owner's commit. */
export interface CheckoutGitSource {
  state(specId: string): Promise<CheckoutGitState>;
  /** `principal`: who commits (the authenticated subject), recorded in the commit's journal. */
  commit(
    specId: string,
    input: CheckoutCommitInput,
    principal: string,
  ): Promise<CheckoutCommitResult>;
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
  };
}
