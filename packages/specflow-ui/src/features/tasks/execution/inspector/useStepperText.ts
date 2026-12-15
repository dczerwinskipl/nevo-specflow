import { useTranslation } from 'react-i18next';
import type { WorkflowActor } from '@nevo/specflow-contracts/workflow';
import { agentNameParts } from '../../../../shared/agents/agentDisplayName';
import { formatRelativeTime, useNow } from '../../../../shared/operations/panel/relativeTime';
import { personLabel } from '../presentation';
import { useViewer } from '../useViewer';
import type { Arrival, AttemptEnd } from './stepperModel';

/**
 * The stepper's words for its facts: who (a person, or an agent by its provider only, never the
 * exact model), when (relative to now), how an attempt ended and why it ran again.
 */
export function useStepperText() {
  const { t, i18n } = useTranslation();
  const now = useNow();
  const viewer = useViewer();
  const you = t('workflowExecution.actor.you');

  const actor = (value: WorkflowActor, inSentence = false) => {
    if (value.class === 'agent') {
      return (
        agentNameParts({
          provider: value.details.provider,
          providerTitle: value.details.providerTitle,
        }).provider ?? value.details.provider
      );
    }

    const name = personLabel(t, value.details.actorId, viewer);

    return name === you && !inSentence ? t('workflowExecution.inspector.you') : name;
  };

  const ago = (iso: string) => formatRelativeTime(iso, now, i18n.language) ?? iso;

  const end = (value: AttemptEnd) => {
    switch (value.kind) {
      case 'result':
        return value.result.label;
      case 'rejected':
        return t('workflowExecution.nowGrammar.rejectedBy', { actor: actor(value.by, true) });
      case 'returned':
        return t('workflowExecution.inspector.endReturned', { step: value.to });
      case 'abandoned':
        return t('workflowExecution.inspector.endAbandoned');
      case 'taken-over':
        return t('workflowExecution.inspector.endTakenOver');
      default:
        return t('workflowExecution.inspector.endEnded');
    }
  };

  const arrival = (value: Arrival) =>
    value.kind === 'sent-back'
      ? t('workflowExecution.inspector.arrivedAfter', { result: value.result, step: value.from })
      : value.kind === 'rejected'
        ? t('workflowExecution.inspector.arrivedRejected')
        : value.from
          ? t('workflowExecution.inspector.arrivedReturnFrom', { step: value.from })
          : t('workflowExecution.inspector.arrivedReturn');

  return { actor, ago, end, arrival };
}
