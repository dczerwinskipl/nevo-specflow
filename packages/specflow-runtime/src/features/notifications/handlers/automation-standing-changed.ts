import type { AutomationNeed, AutomationStanding } from '@nevo/specflow-contracts/automation';

import type { EventHandler } from '../../../events';
import type { AutomationEvents } from '../../automation';
import type { NotificationDeliveryWorker } from '../delivery';
import type { NotificationDisplayNames, ReadNotificationDisplayNames } from '../messages';
import {
  classifyAutomationNeedNotification,
  classifyAutomationStandingNotification,
} from '../policy';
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
  readonly needsYou: readonly AutomationNeed[];
}

export async function processAutomationSnapshot(
  snapshot: AutomationStandingSnapshot,
  authz: NotificationAuthorizationDependencies,
  worker: NotificationDeliveryWorker,
  readDisplayNames?: ReadNotificationDisplayNames,
): Promise<void> {
  const principals = resolveNotificationPrincipals(authz, snapshot.principal);
  const specNames: NotificationDisplayNames = readDisplayNames
    ? await readDisplayNames({ specId: snapshot.specId }).catch(
        (): NotificationDisplayNames => ({}),
      )
    : {};

  let activeBlockerPrefix: string | undefined;
  const activeNeedPrefixes: string[] = [];
  for (const principal of principals) {
    const access = canPrincipalViewSpec(authz, principal, snapshot.specId);
    if (!access.allowed) {
      continue;
    }

    const decision = classifyAutomationStandingNotification({
      specId: snapshot.specId,
      state: snapshot.state,
      ...(snapshot.pausedBy ? { pausedBy: snapshot.pausedBy } : {}),
      ...(snapshot.standing ? { standing: snapshot.standing } : {}),
      canViewProviderLimits: access.canViewProviderLimits,
      ...(specNames.specTitle ? { specTitle: specNames.specTitle } : {}),
    });
    if (decision) {
      activeBlockerPrefix = decision.dedupePrefix;
      worker.enqueueAndDeliver(principal, decision);
    }

    // Also notify about actionable Tasks in `needsYou` even while Automation continues other work.
    if (
      snapshot.state !== 'off' &&
      !(snapshot.state === 'paused' && snapshot.pausedBy === 'owner')
    ) {
      for (const need of snapshot.needsYou) {
        const needNames: NotificationDisplayNames = readDisplayNames
          ? await readDisplayNames({ specId: snapshot.specId, taskId: need.taskId }).catch(
              (): NotificationDisplayNames => specNames,
            )
          : specNames;
        const needDecision = classifyAutomationNeedNotification({
          specId: snapshot.specId,
          taskId: need.taskId,
          cause: need.cause,
          ...(need.source !== undefined ? { source: need.source } : {}),
          ...(snapshot.standing?.since ? { since: snapshot.standing.since } : {}),
          ...(needNames.specTitle ? { specTitle: needNames.specTitle } : {}),
          ...(needNames.taskTitle ? { taskTitle: needNames.taskTitle } : {}),
        });
        if (needDecision) {
          if (needDecision.dedupePrefix) {
            activeNeedPrefixes.push(needDecision.dedupePrefix);
          }

          worker.enqueueAndDeliver(principal, needDecision);
        }
      }
    }
  }

  // Resolve any previous blocker or needsYou episodes for this spec that are no longer active.
  worker.resolvePrefix(
    `automation-blocker:${snapshot.specId}:`,
    activeBlockerPrefix ? [activeBlockerPrefix] : undefined,
  );
  worker.resolvePrefix(
    `automation-need:${snapshot.specId}:`,
    activeNeedPrefixes.length > 0 ? activeNeedPrefixes : undefined,
  );
}

export function onAutomationStandingChanged(deps: {
  readonly readAutomation: (specId: string) => Promise<AutomationStandingSnapshot | undefined>;
  readonly readDisplayNames?: ReadNotificationDisplayNames;
  readonly authz: NotificationAuthorizationDependencies;
  readonly worker: NotificationDeliveryWorker;
}): EventHandler<AutomationEvents['automation.standing-changed']> {
  return async (event) => {
    const snapshot = await deps.readAutomation(event.specId).catch(() => undefined);
    if (!snapshot) {
      return;
    }

    await processAutomationSnapshot(snapshot, deps.authz, deps.worker, deps.readDisplayNames);
  };
}
