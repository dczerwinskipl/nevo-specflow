import { message } from '../../../i18n/message';
import {
  OperationProgress,
  type OperationProgressStep,
} from '../../../shared/operations/progress/OperationProgress';
import type { OperationStepStatus } from '@nevo/specflow-contracts/operations';

type UpdateStep = 'checking' | 'merging' | 'committing';

const STEPS: readonly UpdateStep[] = ['checking', 'merging', 'committing'];

/**
 * The step an update request is in, from its journal stage as the status reads it: no operation
 * yet while the Engine checks the branch again before it reserves the update; `reserved` and
 * `merge-initiated` while Git merges; `merged-clean` and `commit-initiated` while the merge commit
 * is made; `completed` once everything is done (the request is still answering). Any other stage
 * (a merge that stopped in conflicts, which the request answers next) leaves the merge running.
 */
export function updateStepOf(stage: string | undefined): UpdateStep | 'done' {
  switch (stage) {
    case undefined:
      return 'checking';
    case 'merged-clean':
    case 'commit-initiated':
      return 'committing';
    case 'completed':
      return 'done';
    default:
      return 'merging';
  }
}

/** The checklist of an Update branch request in flight: what the Engine is doing now. */
export function branchUpdateProgressSteps(
  stage: string | undefined,
  integration: string,
): readonly OperationProgressStep[] {
  const current = updateStepOf(stage);
  const reached = current === 'done' ? STEPS.length : STEPS.indexOf(current);

  return STEPS.map((step, index) => {
    const status: OperationStepStatus =
      index < reached ? 'done' : index === reached ? 'running' : 'pending';
    const key = `git.branchUpdate.progress.${step}` as const;

    return {
      id: step,
      label: message(`${key}.title`, { integration }),
      ...(status === 'pending'
        ? {}
        : {
            description: message(status === 'done' ? `${key}.done` : `${key}.running`, {
              integration,
            }),
          }),
      status,
    };
  });
}

/** The Update branch request's progress, the way Create shows its steps. */
export function UpdateProgress({
  stage,
  integration,
}: {
  /** The update's journal stage as the status last read it; `undefined` before it is reserved. */
  readonly stage: string | undefined;
  readonly integration: string;
}) {
  return (
    <OperationProgress
      steps={branchUpdateProgressSteps(stage, integration)}
      label={message('git.branchUpdate.progress.label')}
      className="py-1"
    />
  );
}
