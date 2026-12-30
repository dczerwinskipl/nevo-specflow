import type { SpecFlowEngine } from '../../../application';
import type { CloseFilesChoice } from '../cleanup/model';
import { readCloseJournal } from '../journal/store';
import { explainedRefusal } from '../model';
import { closeSpecification, type CloseSpecificationResult } from './specification';
import { closeWorkspace, closeWorktree } from './worktree';

/**
 * Runs a reserved Close again from the stage it stopped in, as recorded: only the decision about the
 * files of its worktree can be replaced.
 */
export async function resumeClose(
  engine: SpecFlowEngine,
  operationId: string,
  files?: CloseFilesChoice,
  /** The person who asks: a Close through a change request goes on with their rights. */
  startedBy?: string,
): Promise<CloseSpecificationResult> {
  const plan = (await readCloseJournal(engine.context, operationId))?.plan;
  if (!plan) {
    throw explainedRefusal('CLOSE_CONFLICT', 'There is no Close with this operation ID.');
  }

  const request = { operationId, specId: plan.specId, ...(files ? { files } : {}) };
  switch (plan.kind) {
    case 'workspace-close':
      return closeWorkspace(engine, { ...request, workspaceId: plan.source.workspaceId });
    case 'worktree-close':
      return closeWorktree(engine, {
        ...request,
        finishAfterExternalMerge: plan.finishAfterExternalMerge === true,
      });
    case 'specification-close':
      return closeSpecification(engine, {
        ...request,
        ...(startedBy !== undefined ? { startedBy } : {}),
        ...(plan.source.instanceId
          ? { integrateToTargetBranch: plan.integrateToTargetBranch === true }
          : {}),
      });
  }
}
