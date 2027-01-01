import type { EventHandler } from '../../../events';
import type { SessionEvents, SessionNotificationContext } from '../../sessions';
import type { NotificationDeliveryWorker } from '../delivery';
import {
  formatAgentDisplayName,
  type NotificationDisplayNames,
  type ReadNotificationDisplayNames,
} from '../messages';
import {
  classifyManualStepFinishedNotification,
  classifyManualTurnAwaitingReplyNotification,
} from '../policy';
import {
  canPrincipalViewSession,
  resolveNotificationPrincipals,
  type NotificationAuthorizationDependencies,
} from '../recipients';
import type { AttemptNotificationState } from './turn-asks';

export function onTurnEnded(deps: {
  readonly getSessionContext: (
    sessionId: string,
    turnId?: string,
  ) => Promise<SessionNotificationContext | undefined>;
  readonly readAttemptState?: (attemptId: string) => Promise<AttemptNotificationState | undefined>;
  readonly readDisplayNames?: ReadNotificationDisplayNames;
  readonly authz: NotificationAuthorizationDependencies;
  readonly worker: NotificationDeliveryWorker;
}): EventHandler<SessionEvents['session.turn-ended']> {
  return async (event) => {
    if (event.outcome === 'unknown' || event.outcome !== 'completed') {
      return;
    }

    const ctx = await deps.getSessionContext(event.sessionId, event.turnId).catch(() => undefined);
    if (!ctx?.turn) {
      return;
    }

    const specId = event.specId ?? ctx.specId;
    const attemptState =
      event.attemptId && deps.readAttemptState
        ? await deps.readAttemptState(event.attemptId).catch(() => undefined)
        : undefined;
    const agentName = formatAgentDisplayName(ctx.provider);
    const names: NotificationDisplayNames =
      (specId || event.taskId) && deps.readDisplayNames
        ? await deps
            .readDisplayNames({
              ...(specId ? { specId } : {}),
              ...(event.taskId ? { taskId: event.taskId } : {}),
            })
            .catch((): NotificationDisplayNames => ({}))
        : {};

    const decision =
      classifyManualStepFinishedNotification({
        sessionId: event.sessionId,
        turnId: event.turnId,
        ...(event.attemptId ? { attemptId: event.attemptId } : {}),
        ...(specId ? { specId } : {}),
        ...(names.specTitle ? { specTitle: names.specTitle } : {}),
        ...(names.taskTitle ? { taskTitle: names.taskTitle } : {}),
        ...(agentName ? { agentName } : {}),
        outcome: event.outcome,
        ...(ctx.turn.execution?.origin ? { executionOrigin: ctx.turn.execution.origin } : {}),
        hasSettledResult: attemptState?.hasSettledResult === true,
      }) ??
      classifyManualTurnAwaitingReplyNotification({
        sessionId: event.sessionId,
        turnId: event.turnId,
        ...(specId ? { specId } : {}),
        ...(names.specTitle ? { specTitle: names.specTitle } : {}),
        ...(names.taskTitle ? { taskTitle: names.taskTitle } : {}),
        ...(agentName ? { agentName } : {}),
        outcome: event.outcome,
        ...(ctx.turn.execution?.origin ? { executionOrigin: ctx.turn.execution.origin } : {}),
        hasProposal: attemptState?.hasProposal === true,
      });
    if (!decision) {
      return;
    }

    const principals = resolveNotificationPrincipals(deps.authz, ctx.turn.execution?.initiator);
    for (const principal of principals) {
      if (canPrincipalViewSession(deps.authz, principal, event.sessionId, specId)) {
        deps.worker.enqueueAndDeliver(principal, decision);
      }
    }
  };
}
