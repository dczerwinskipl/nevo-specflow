import type { HostingProvider } from '@nevo/specflow-contracts/specs';
import { message } from '../../../../i18n/message';
import type {
  OperationProgressNeutral,
  OperationProgressStep,
} from '../../../../shared/operations/progress/OperationProgress';
import type { KnownCreationStage } from '../../read-model';

const WITH_PUSH: readonly KnownCreationStage[] = ['checking', 'pushing', 'creating'];

/**
 * The steps of a request to create one, at `at`; `failed`: it stopped there. Without a push nothing
 * comes before the host but a short check, so it is one step.
 */
export function creationSteps(
  { pushes, at, failed = false }: { pushes: boolean; at: KnownCreationStage; failed?: boolean },
  { term }: HostingProvider,
  remote: string,
): readonly OperationProgressStep[] {
  const steps = pushes ? WITH_PUSH : (['creating'] as const);
  const current = pushes ? WITH_PUSH.indexOf(at) : 0;

  return steps.map((id, index) => ({
    id,
    label:
      id === 'creating'
        ? message(`git.changeRequests.create.progress.creating.${term}`)
        : message(`git.changeRequests.create.progress.${id}`, { remote }),
    status: index < current ? 'done' : index > current ? 'pending' : failed ? 'failed' : 'running',
  }));
}

/** While the Runtime has not told a step: what the request is for, without a bar. */
export const unknownStep = ({ term }: HostingProvider): OperationProgressNeutral => ({
  label: message(`git.changeRequests.create.progress.creating.${term}`),
});

export const progressLabel = ({ term }: HostingProvider) =>
  message(`git.changeRequests.create.progress.label.${term}`);
