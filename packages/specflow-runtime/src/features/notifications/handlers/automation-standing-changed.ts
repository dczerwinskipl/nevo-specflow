import type { AutomationStanding } from '@nevo/specflow-contracts/automation';

import type { EventHandler } from '../../../events';
import type { AutomationEvents } from '../../automation';
import type { NotificationDeliveryWorker } from '../delivery';
import { classifyAutomationStandingNotification } from '../policy';
import {
  canPrincipalViewSpec,
  resolveNotificationPrincipals,
  type NotificationAuthorizationDependencies,
} from '../recipients';

export interface AutomationStandingSnapshot {
  readonly specId: string;
  readonly principal: string;
  readonly state: 'on' | 'paused' | 'off' | 'unreadable';
  readonly pausedBy?: 'owner' | 'specification-returned';
  readonly standing?: AutomationStanding;
}

export function onAutomationStandingChanged(deps: {
  readonly readAutomation: (specId: string) => Promise<AutomationStandingSnapshot | undefined>;
  readonly authz: NotificationAuthorizationDependencies;
  readonly worker: NotificationDeliveryWorker;
}): EventHandler<AutomationEvents['automation.standing-changed']> {
  return async (event) => {
    const snapshot = await deps.readAutomation(event.specId).catch(() => undefined);
    if (!snapshot) {
      return;
    }

    const principals = resolveNotificationPrincipals(deps.authz, snapshot.principal);
    for (const principal of principals) {
      const access = canPrincipalViewSpec(deps.authz, principal, snapshot.specId);
      if (!access.allowed) {
        continue;
      }

      const decision = classifyAutomationStandingNotification({
        specId: snapshot.specId,
        state: snapshot.state,
        ...(snapshot.pausedBy ? { pausedBy: snapshot.pausedBy } : {}),
        ...(snapshot.standing ? { standing: snapshot.standing } : {}),
        canViewProviderLimits: access.canViewProviderLimits,
      });
      if (decision) {
        deps.worker.enqueueAndDeliver(principal, decision);
      }
    }
  };
}
