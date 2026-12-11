import { useTranslation } from 'react-i18next';
import type { SessionListItem } from '@nevo/specflow-contracts/sessions';
import { OperationalRow } from '../../../shared/operational-list';
import { useNow } from '../../../shared/operations/panel/relativeTime';
import { SessionProviderIcon } from '../shared/SessionProviderIcon';
import { sessionRowFacts, sessionRowStatus, type SessionRowAgent } from '../shared/sessionRow';
import { sessionTitleOf } from '../shared/agentStepTitle';

/** A list row's agent: its ids and the Runtime's display titles. */
function agentOf(item: SessionListItem): SessionRowAgent {
  return {
    providerId: item.providerId,
    ...(item.providerTitle ? { providerTitle: item.providerTitle } : {}),
    ...(item.modelId ? { modelId: item.modelId } : {}),
    ...(item.modelTitle ? { modelTitle: item.modelTitle } : {}),
    ...(item.effort ? { effort: item.effort } : {}),
  };
}

/**
 * One Session of the Session list read (`GET /api/sessions`): the Specification Sessions list's
 * row, also the Task screen's Sessions (the same data, the same row): its title (an agent step
 * Session by its step and Task), age, agent, Tasks and effective status.
 */
export function SessionListRow({
  item,
  onOpen,
  ownTaskId,
}: {
  readonly item: SessionListItem;
  readonly onOpen: (sessionId: string) => void;
  /** The Task whose own screen lists the row: a Session of only that Task says no Task count. */
  readonly ownTaskId?: string;
}) {
  const { t, i18n } = useTranslation();
  const now = useNow();
  const taskIds = item.association.kind === 'specification' ? item.association.taskIds : [];
  const onlyOwnTask = ownTaskId !== undefined && taskIds.length === 1 && taskIds[0] === ownTaskId;

  return (
    <OperationalRow
      leading={<SessionProviderIcon providerId={item.providerId} />}
      primary={sessionTitleOf(item.title, item.agentStep) ?? t('sessions.untitled')}
      onPrimaryClick={() => onOpen(item.sessionId)}
      factsLayout="inline"
      compactFacts={sessionRowFacts(
        {
          ...(item.agentStep ? { attempt: item.agentStep.attempt } : {}),
          lastActivityAt: item.lastActivityAt,
          agent: agentOf(item),
          taskCount: onlyOwnTask ? 0 : taskIds.length,
        },
        t,
        now,
        i18n.language,
      )}
      supporting={sessionRowStatus(item.readiness, agentOf(item), t)}
      dataAttributes={{
        'data-session-row': item.sessionId,
        'data-focus-key': `session:${item.sessionId}`,
      }}
    />
  );
}
