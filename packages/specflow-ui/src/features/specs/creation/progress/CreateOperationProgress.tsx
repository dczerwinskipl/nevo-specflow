import { useTranslation } from 'react-i18next';
import { Alert } from '@nevo/ui';
import type { CreateSpecRequest } from '@nevo/specflow-contracts/specs';
import { OperationProgress } from '../../../../shared/operations/progress/OperationProgress';
import { createFailureTitleKey } from '../errors/CreateFailureAlert';
import {
  createCompletedSteps,
  createNeutralProgress,
  createProgressLabel,
  createProgressSteps,
} from './createProgress';
import type { CreateFailure } from '../errors/createFailure';
import type { OperationStepView } from '../../../../shared/operations/progress/progressState';

/**
 * The progress of the page: the steps the Runtime reported as a bar with the one that runs, the
 * whole list on request (or ONE neutral row while none is known, calmer still when the live stream
 * is unavailable; steps are never simulated) and, best effort, the failure code the stream
 * reported. A finished Create shows every step done. Presentation only: the page owns the stream
 * (`useCreateOperationProgress`).
 */
export function CreateOperationProgress({
  steps,
  lost,
  reportedFailure,
  target,
  working,
  completed,
  commits = false,
  newWorkspace,
  monitoring,
  firstStep,
}: {
  /** What the live stream reported, or the Runtime's record while the stream has nothing to say. */
  steps: readonly OperationStepView[];
  /** The live stream failed or ended early. */
  lost: boolean;
  reportedFailure: CreateFailure | undefined;
  /** The request's target, when this page knows the request (it sizes the finished checklist). */
  target: CreateSpecRequest['target'];
  working: boolean;
  completed: boolean;
  /** The Engine commits the scaffold (Git enabled): a finished checklist includes that step. */
  commits?: boolean;
  /** The Create makes a new workspace (and so reserves a branch), as the page derives it. */
  newWorkspace: boolean;
  /** The Runtime accepted the operation and it is watched through the inspection endpoint. */
  monitoring: boolean;
  /**
   * Create with an agent: the first step the agent starts (its row names it) and, once Create
   * completed, whether the agent started.
   */
  firstStep?: { readonly title: string; readonly started?: boolean } | undefined;
}) {
  const { t } = useTranslation();
  if (completed) {
    return (
      <OperationProgress
        steps={createCompletedSteps(
          target,
          commits,
          newWorkspace,
          firstStep?.started !== undefined
            ? { title: firstStep.title, started: firstStep.started }
            : undefined,
        )}
        label={createProgressLabel}
        list
      />
    );
  }

  if (!working) {
    return null;
  }

  return (
    <>
      <OperationProgress
        steps={createProgressSteps(steps, newWorkspace, firstStep?.title)}
        label={createProgressLabel}
        neutral={createNeutralProgress(monitoring && lost)}
        list
      />
      {reportedFailure && (
        <Alert role="status" tone="attention" title={t('create.monitoring.reportedTitle')}>
          <p>
            {t('create.monitoring.reportedBody', {
              reason: t(createFailureTitleKey(reportedFailure)),
            })}
          </p>
        </Alert>
      )}
    </>
  );
}
