import { useTranslation } from 'react-i18next';
import type { SessionListItem } from '@nevo/specflow-contracts/sessions';
import { OperationalRow } from '../../../shared/operational-list';
import { useNow } from '../../../shared/operations/panel/relativeTime';
import { SessionProviderIcon } from '../shared/SessionProviderIcon';
import {
  sessionKindOf,
  sessionRowFacts,
  sessionRowStatus,
  type SessionRowAgent,
} from '../shared/sessionRow';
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
  // On the Task's own screen the Task is implied: an agent step Session is its step and attempt
  // ("Implementation · attempt 2"), and no kind is said (owner, 2026-12-11).
  const own = ownTaskId !== undefined;
  const ownStep =
    own && item.agentStep && sessionTitleOf(item.title, item.agentStep) !== item.title
      ? t('sessions.list.stepAttempt', {
          step: item.agentStep.stepTitle,
          attempt: item.agentStep.attempt,
        })
      : undefined;
  const kind = own ? undefined : sessionKindOf(item, t);

  return (
    <OperationalRow
      leading={<SessionProviderIcon providerId={item.providerId} />}
      primary={
        <span className="line-clamp-2 [overflow-wrap:anywhere]">
          {ownStep ?? sessionTitleOf(item.title, item.agentStep) ?? t('sessions.untitled')}
        </span>
      }
      onPrimaryClick={() => onOpen(item.sessionId)}
      factsLayout={own ? 'inline' : 'columns'}
      compactFacts={sessionRowFacts(
        {
          lastActivityAt: item.lastActivityAt,
          agent: agentOf(item),
          taskCount:
            item.association.kind === 'specification' ? item.association.taskIds.length : 0,
          ...(kind ? { kind } : {}),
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
