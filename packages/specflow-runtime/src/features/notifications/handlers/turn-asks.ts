import type { EventHandler } from '../../../events';
import type { SessionEvents, SessionNotificationContext } from '../../sessions';
import type { NotificationDeliveryWorker } from '../delivery';
import {
  formatAgentDisplayName,
  type NotificationDisplayNames,
  type ReadNotificationDisplayNames,
} from '../messages';
import { classifyInteractionNotification, classifyTaskChangeNotification } from '../policy';
import {
  canPrincipalViewSession,
  resolveNotificationPrincipals,
  type NotificationAuthorizationDependencies,
} from '../recipients';

export interface AttemptNotificationState {
  readonly openTaskChangeId?: string;
  readonly hasProposal?: boolean;
  readonly hasSettledResult: boolean;
}

export function onTurnAsks(deps: {
  readonly getSessionContext: (
    sessionId: string,
    turnId?: string,
  ) => Promise<SessionNotificationContext | undefined>;
  readonly readAttemptState?: (attemptId: string) => Promise<AttemptNotificationState | undefined>;
  readonly readDisplayNames?: ReadNotificationDisplayNames;
  readonly authz: NotificationAuthorizationDependencies;
  readonly worker: NotificationDeliveryWorker;
}): EventHandler<SessionEvents['session.turn-asks']> {
  return async (event) => {
    const ctx = await deps.getSessionContext(event.sessionId, event.turnId).catch(() => undefined);
    if (!ctx) {
      return;
    }

    const specId = event.specId ?? ctx.specId;
    const principals = resolveNotificationPrincipals(deps.authz, ctx.turn?.execution?.initiator);
    const authorizedPrincipals = principals.filter((principal) =>
      canPrincipalViewSession(deps.authz, principal, event.sessionId, specId),
    );
    if (authorizedPrincipals.length === 0) {
      return;
    }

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

    for (const interaction of ctx.pendingInteractions) {
      const decision = classifyInteractionNotification({
        sessionId: event.sessionId,
        turnId: interaction.turnId,
        interactionId: interaction.interactionId,
        kind: interaction.kind,
        ...(specId ? { specId } : {}),
        ...(names.specTitle ? { specTitle: names.specTitle } : {}),
        ...(names.taskTitle ? { taskTitle: names.taskTitle } : {}),
        ...(agentName ? { agentName } : {}),
      });
      for (const principal of authorizedPrincipals) {
        deps.worker.enqueueAndDeliver(principal, decision);
      }
    }

    if (specId && event.attemptId && deps.readAttemptState) {
      const attemptState = await deps.readAttemptState(event.attemptId).catch(() => undefined);
      if (attemptState?.openTaskChangeId) {
        const decision = classifyTaskChangeNotification({
          specId,
          attemptId: event.attemptId,
          proposalId: attemptState.openTaskChangeId,
          sessionId: event.sessionId,
          ...(names.specTitle ? { specTitle: names.specTitle } : {}),
          ...(names.taskTitle ? { taskTitle: names.taskTitle } : {}),
          ...(agentName ? { agentName } : {}),
        });
        for (const principal of authorizedPrincipals) {
          deps.worker.enqueueAndDeliver(principal, decision);
        }
      }
    }
  };
}
