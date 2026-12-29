import { Alert, Collapsible, InlineNote } from '@nevo/ui';
import { Link } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useApplicationCollection } from '../../../app/navigation/ApplicationLocation';
import { GitOperationText } from '../../git';
import { useCheckoutGitState } from '../../git/read-model';
import { openTasksText } from './presentation';
import {
  refusedTasks,
  workflowRefusalKey,
  workflowRefusalOf,
  type WorkflowRefusal,
} from './refusal';

interface WorkflowRefusalAlertProps {
  readonly error: unknown;
  readonly title?: string;
  readonly retrySafe?: boolean;
  readonly specId?: string | undefined;
  readonly inDialog?: boolean;
  readonly actions?: ReactNode;
}

/**
 * A refused workflow command, explained by its code (`role="alert"`). With `retrySafe` a lost answer
 * says the same request may be sent again (a repeated finish returns the recorded result). With
 * `specId` a completion refused for open notes leads to the Notes page, as its Needs you entry does.
 * A dialog passes `inDialog`: its status has no box of its own. What an unfinished Git operation
 * refused is said by its name, with `specId` only for as long as it lasts.
 */
export function WorkflowRefusalAlert(props: WorkflowRefusalAlertProps) {
  const refusal = workflowRefusalOf(props.error);
  if (refusal.outcomeUnknown || !(refusal.gitOperation || refusal.commitBlocked)) {
    return <RefusalText {...props} />;
  }

  return props.specId === undefined ? (
    refusal.gitOperation ? (
      <InlineNote announce="alert" tone="attention">
        <GitOperationText operation={refusal.gitOperation} />
      </InlineNote>
    ) : (
      <RefusalText {...props} />
    )
  ) : (
    <RefusedInCheckout {...props} specId={props.specId} refusal={refusal} />
  );
}

/**
 * A refusal an unfinished Git operation explains, as the Git state has it now. On a page the operation
 * stands in place of the refused action already; a dialog says it itself.
 */
function RefusedInCheckout({
  refusal,
  ...props
}: WorkflowRefusalAlertProps & { readonly specId: string; readonly refusal: WorkflowRefusal }) {
  const { state } = useCheckoutGitState(props.specId);
  const operation = state ? state.operation : refusal.gitOperation;
  if (operation) {
    return props.inDialog ? (
      <InlineNote announce="alert" tone="attention">
        <GitOperationText specId={props.specId} operation={operation} />
      </InlineNote>
    ) : null;
  }

  return refusal.gitOperation ? null : <RefusalText {...props} />;
}

function RefusalText({
  error,
  title,
  retrySafe = false,
  specId,
  inDialog = false,
  actions,
}: WorkflowRefusalAlertProps) {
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
  if (refusal.notWithdrawn && refusal.detail) {
    return (
      <Alert role="alert" tone="attention">
        <div className="grid min-w-0 gap-1">
          <p>{summary}</p>
          <Collapsible density="inline">
            <Collapsible.Trigger>
              {t('workflowExecution.attemptCommit.details')}
            </Collapsible.Trigger>
            <Collapsible.Content>
              <p className="text-body-sm wrap-anywhere">{refusal.detail}</p>
            </Collapsible.Content>
          </Collapsible>
        </div>
      </Alert>
    );
  }

  const reviewNotes =
    specId !== undefined && !refusal.outcomeUnknown && refusal.code === 'WORKFLOW_NOTES_OPEN' ? (
      <ReviewNotesLink specId={specId} />
    ) : undefined;
  if (inDialog) {
    return (
      <InlineNote announce="alert" tone="danger" title={title} actions={reviewNotes ?? actions}>
        {detail ? (
          <span className="grid gap-1">
            <span>{summary}</span>
            <span className="text-xs opacity-90">{detail}</span>
          </span>
        ) : (
          summary
        )}
      </InlineNote>
    );
  }

  return (
    <Alert role="alert" tone="danger" title={title} actions={actions}>
      {detail ? (
        <div className="space-y-1">
          <p>{summary}</p>
          <p className="text-xs opacity-90">{detail}</p>
        </div>
      ) : (
        summary
      )}
      {reviewNotes ? <span className="ml-1">{reviewNotes}</span> : null}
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
      className="font-medium text-content-link underline-offset-2 hover:underline"
    >
      {t('taskOverview.attention.action.review-notes')}
    </Link>
  );
}
