import { Alert } from '@nevo/ui';
import { Link } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { useApplicationCollection } from '../../../app/navigation/ApplicationLocation';
import { openTasksText } from './presentation';
import { refusedTasks, workflowRefusalKey, workflowRefusalOf } from './refusal';

/**
 * A refused workflow command, explained by its code (`role="alert"`). With `retrySafe` a lost answer
 * says the same request may be sent again (a repeated finish returns the recorded result). With
 * `specId` a completion refused for open notes leads to the Notes page, as its Needs you entry does.
 */
export function WorkflowRefusalAlert({
  error,
  title,
  retrySafe = false,
  specId,
}: {
  readonly error: unknown;
  readonly title?: string;
  readonly retrySafe?: boolean;
  readonly specId?: string | undefined;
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
      {specId !== undefined && !refusal.outcomeUnknown && refusal.code === 'WORKFLOW_NOTES_OPEN' ? (
        <ReviewNotesLink specId={specId} />
      ) : null}
    </Alert>
  );
}

function ReviewNotesLink({ specId }: { readonly specId: string }) {
  const { t } = useTranslation();
  const collection = useApplicationCollection();

  return (
    <Link
      to="/specs/$specId/notes"
      params={{ specId }}
      search={{ collection }}
      className="ml-1 font-medium text-content-link underline-offset-2 hover:underline"
    >
      {t('taskOverview.attention.action.review-notes')}
    </Link>
  );
}
