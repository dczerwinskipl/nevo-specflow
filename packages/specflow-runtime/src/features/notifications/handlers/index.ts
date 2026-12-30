import type { EventSubscriptions } from '../../../events';
import type { AutomationEvents } from '../../automation';
import type { SessionEvents, SessionNotificationContext } from '../../sessions';
import type { NotificationDeliveryWorker } from '../delivery';
import type { NotificationAuthorizationDependencies } from '../recipients';
import {
  onAutomationStandingChanged,
  type AutomationStandingSnapshot,
} from './automation-standing-changed';
import { onTurnAsks } from './turn-asks';
import { onTurnEnded } from './turn-ended';

export function handleNotificationEvents(
  events: EventSubscriptions<SessionEvents & AutomationEvents>,
  deps: {
    readonly getSessionContext: (
      sessionId: string,
      turnId?: string,
    ) => Promise<SessionNotificationContext | undefined>;
    readonly hasOpenTaskChange?: (specId: string, attemptId: string) => Promise<boolean>;
    readonly hasSettledAttemptResult?: (
      specId: string | undefined,
      attemptId: string,
    ) => Promise<boolean>;
    readonly readAutomation: (specId: string) => Promise<AutomationStandingSnapshot | undefined>;
    readonly authz: NotificationAuthorizationDependencies;
    readonly worker: NotificationDeliveryWorker;
  },
): () => void {
  const offTurnAsks = events.on(
    'session.turn-asks',
    'notifications',
    onTurnAsks({
      getSessionContext: deps.getSessionContext,
      ...(deps.hasOpenTaskChange ? { hasOpenTaskChange: deps.hasOpenTaskChange } : {}),
      authz: deps.authz,
      worker: deps.worker,
    }),
  );
  const offTurnEnded = events.on(
    'session.turn-ended',
    'notifications',
    onTurnEnded({
      getSessionContext: deps.getSessionContext,
      ...(deps.hasSettledAttemptResult
        ? { hasSettledAttemptResult: deps.hasSettledAttemptResult }
        : {}),
      authz: deps.authz,
      worker: deps.worker,
    }),
  );
  const offStanding = events.on(
    'automation.standing-changed',
    'notifications',
    onAutomationStandingChanged({
      readAutomation: deps.readAutomation,
      authz: deps.authz,
      worker: deps.worker,
    }),
  );

  return () => {
    offTurnAsks();
    offTurnEnded();
    offStanding();
  };
}
