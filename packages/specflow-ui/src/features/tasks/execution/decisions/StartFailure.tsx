import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { Alert, InlineNote, Typography } from '@nevo/ui';
import { isApiError } from '../../../../api';
import { writeOutcomeUnknown } from '../../../../shared/http/apiErrorCode';
import { GitOperationText } from '../../../git';
import { agentUnavailableWhy } from '../agent/agentBlockerKey';
import {
  NO_AGENT_REASONS,
  anotherAgentMayStart,
  gitOperationOf,
  optionOfRefusal,
} from '../agent/agentOption';
import { workflowRefusalKey, workflowRefusalOf } from '../refusal';

/** Whether the owner gets past a refused start by choosing another agent. */
export function anotherAgentHelps(error: unknown): boolean {
  const option = optionOfRefusal(error);

  return option?.kind === 'unavailable' && anotherAgentMayStart(option);
}

function causeOf(t: TFunction, error: Error, locale: string): string {
  const option = optionOfRefusal(error);
  if (option?.kind === 'unavailable') {
    return (NO_AGENT_REASONS as readonly string[]).includes(option.reason)
      ? t('agentNotes.decision.carrier.startFailure.choose')
      : agentUnavailableWhy(option, t, '', locale);
  }

  const refusal = workflowRefusalOf(error);
  switch (refusal.code) {
    case 'WORKFLOW_NOTE_STATE_INVALID':
    case 'WORKFLOW_NOTE_CHANGED':
    case 'WORKFLOW_SUBJECT_NOT_FOUND':
      return t('agentNotes.decision.carrier.startFailure.notWaiting');
    case 'WORKFLOW_AGENT_UNAVAILABLE':
      return t('agentNotes.decision.carrier.startFailure.again');
  }

  const key = workflowRefusalKey(refusal);
  if (key !== 'workflowExecution.refusal.generic') {
    return t(key, { tasks: '' });
  }

  return isApiError(error) && error.kind !== 'conflict'
    ? t(`apiErrors.kind.${error.kind}.title`)
    : t('agentNotes.decision.carrier.startFailure.again');
}

/** Why the agent of a decision did not start. */
export function StartFailure({
  error,
  specId,
  inDialog = false,
}: {
  readonly error: Error;
  readonly specId: string;
  /** The status of a dialog has no box of its own. */
  readonly inDialog?: boolean;
}) {
  const { t, i18n } = useTranslation();
  // A lost answer: the same request again never starts a second agent.
  const unconfirmed = writeOutcomeUnknown(error);

  const operation = gitOperationOf(optionOfRefusal(error));
  const Message = inDialog ? InlineNote : Alert;

  return (
    <Message
      role="alert"
      tone="attention"
      title={t(
        unconfirmed
          ? 'agentNotes.decision.carrier.startFailure.unconfirmed'
          : 'agentNotes.decision.carrier.startFailure.failed',
      )}
    >
      <Typography as="p" variant="body-sm">
        {unconfirmed ? (
          t('agentNotes.decision.carrier.startFailure.unconfirmedHelp')
        ) : operation ? (
          <GitOperationText specId={specId} operation={operation} />
        ) : (
          causeOf(t, error, i18n.language)
        )}
      </Typography>
    </Message>
  );
}
