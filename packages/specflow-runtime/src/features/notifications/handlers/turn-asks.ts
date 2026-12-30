import type { EventHandler } from '../../../events';
import type { SessionEvents } from '../../sessions';
import type { SessionNotificationContext } from '../../sessions';
import type { NotificationDeliveryWorker } from '../delivery';
import { classifyInteractionNotification, classifyTaskChangeNotification } from '../policy';
import {
  canPrincipalViewSession,
  resolveNotificationPrincipals,
  type NotificationAuthorizationDependencies,
} from '../recipients';

export function onTurnAsks(deps: {
  readonly getSessionContext: (
    sessionId: string,
    turnId?: string,
  ) => Promise<SessionNotificationContext | undefined>;
  readonly hasOpenTaskChange?: (specId: string, attemptId: string) => Promise<boolean>;
  readonly authz: NotificationAuthorizationDependencies;
  readonly worker: NotificationDeliveryWorker;
}): EventHandler<SessionEvents['session.turn-asks']> {
  return async (event) => {
    const ctx = await deps.getSessionContext(event.sessionId, event.turnId).catch(() => undefined);
    if (!ctx) {
      return;
    }

    const principals = resolveNotificationPrincipals(deps.authz, ctx.turn?.execution?.initiator);
    const authorizedPrincipals = principals.filter((principal) =>
      canPrincipalViewSession(deps.authz, principal, event.sessionId, event.specId),
    );
    if (authorizedPrincipals.length === 0) {
      return;
    }

    for (const interaction of ctx.pendingInteractions) {
      const decision = classifyInteractionNotification({
        sessionId: event.sessionId,
        turnId: interaction.turnId,
        interactionId: interaction.interactionId,
        kind: interaction.kind,
        ...(event.specId ? { specId: event.specId } : {}),
      });
      for (const principal of authorizedPrincipals) {
        deps.worker.enqueueAndDeliver(principal, decision);
      }
    }

    if (event.specId && event.attemptId && deps.hasOpenTaskChange) {
      const open = await deps.hasOpenTaskChange(event.specId, event.attemptId).catch(() => false);
      if (open) {
        const decision = classifyTaskChangeNotification({
          specId: event.specId,
          attemptId: event.attemptId,
          sessionId: event.sessionId,
        });
        for (const principal of authorizedPrincipals) {
          deps.worker.enqueueAndDeliver(principal, decision);
        }
      }
    }
  };
}
