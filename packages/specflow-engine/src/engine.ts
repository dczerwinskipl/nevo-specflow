import { openEngineBoundary, type SpecFlowEngine } from './application';
import type { ResolveProjectHomeOptions } from './project/home/home';
import {
  readAttemptCommitHolds,
  readProjectHeldSuspensions,
} from './workflow/agent/finalize/attempt-commit/holds';
import { judgeAgentTaskScopeWrite } from './workflow/agent/scope';
import { specificationCloseBlockers, specificationStepInProgress } from './workflow/composition';

/**
 * Composition root of the opened Engine: the application boundary with the ports one capability
 * supplies to another. Close's Specification exit gate (D07) is the workflow's `closeBlockers`.
 */
export function openSpecFlowEngine(options: ResolveProjectHomeOptions): Promise<SpecFlowEngine> {
  return openEngineBoundary(options, {
    specificationExit: (engine) => (specId) => specificationCloseBlockers(engine, specId),
    stepInProgress: (engine) => (specId) => specificationStepInProgress(engine, specId),
    attemptCommitHolds: (engine) => (workspaceId) => readAttemptCommitHolds(engine, workspaceId),
    projectHeldSuspensions: (engine) => () => readProjectHeldSuspensions(engine),
    agentTaskScopeWrite: (engine) => (executionId, target) =>
      judgeAgentTaskScopeWrite(engine, executionId, target),
  });
}
