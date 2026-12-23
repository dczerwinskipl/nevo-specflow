import { Alert } from '@nevo/ui';
import { useTranslation } from 'react-i18next';
import { openTasksText } from './presentation';
import { refusedTasks, workflowRefusalKey, workflowRefusalOf } from './refusal';

/**
 * A refused workflow command, explained by its code (`role="alert"`). With `retrySafe` a lost answer
 * says the same request may be sent again (a repeated finish returns the recorded result).
 */
export function WorkflowRefusalAlert({
  error,
  title,
  retrySafe = false,
}: {
  readonly error: unknown;
  readonly title?: string;
  readonly retrySafe?: boolean;
}) {
  const { t } = useTranslation();
  const refusal = workflowRefusalOf(error);
  const summary =
    refusal.outcomeUnknown && retrySafe
      ? t('workflowExecution.refusal.outcomeUnknownRetrySafe')
      : t(workflowRefusalKey(refusal), { tasks: openTasksText(t, refusedTasks(refusal)) });
  const detail =
    !refusal.outcomeUnknown &&
    refusal.draftConflicts.length === 0 &&
    refusal.code === 'WORKFLOW_INPUT_INVALID'
      ? refusal.detail
      : undefined;

  return (
    <Alert role="alert" tone="danger" title={title}>
      {detail ? (
        <div className="space-y-1">
          <p>{summary}</p>
          <p className="text-xs opacity-90">{detail}</p>
        </div>
      ) : (
        summary
      )}
    </Alert>
  );
}
