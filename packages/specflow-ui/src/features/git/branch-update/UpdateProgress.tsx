import { message } from '../../../i18n/message';
import {
  OperationProgress,
  type OperationProgressStep,
} from '../../../shared/operations/progress/OperationProgress';

type UpdateStep = 'checking' | 'merging' | 'committing';

const STEPS: readonly UpdateStep[] = ['checking', 'merging', 'committing'];

/**
 * The step an update request is in, from its journal stage as the status reads it: no operation
 * yet while the Engine checks the branch again before it reserves the update; `reserved` and
 * `merge-initiated` while Git merges; `merged-clean`, `staging` and `commit-initiated` while the
 * merge commit is made; `completed` once everything is done (the request is still answering). Any other stage
 * (a merge that stopped in conflicts, which the request answers next) leaves the merge running.
 */
export function updateStepOf(stage: string | undefined): UpdateStep | 'done' {
  switch (stage) {
    case undefined:
      return 'checking';
    case 'merged-clean':
    case 'staging':
    case 'commit-initiated':
      return 'committing';
    case 'completed':
      return 'done';
    default:
      return 'merging';
  }
}

/** The steps of an Update branch request in flight: what the Engine is doing now. */
export function branchUpdateProgressSteps(
  stage: string | undefined,
  integration: string,
): readonly OperationProgressStep[] {
  const current = updateStepOf(stage);
  const reached = current === 'done' ? STEPS.length : STEPS.indexOf(current);

  return STEPS.map((step, index) => ({
    id: step,
    label: message(`git.branchUpdate.progress.${step}.title`, { integration }),
    status: index < reached ? 'done' : index === reached ? 'running' : 'pending',
  }));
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
