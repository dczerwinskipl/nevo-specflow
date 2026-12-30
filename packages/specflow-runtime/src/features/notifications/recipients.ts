import type {
  NotificationCategory,
  NotificationPreferences,
} from '@nevo/specflow-contracts/notifications';
import { SessionCapabilities } from '@nevo/specflow-contracts/sessions';
import { SpecCapabilities } from '@nevo/specflow-contracts/specs';

import type { RequestAuthorization } from '../auth';
import { TRUSTED_LOCAL_SUBJECT } from '../auth/authorization/request-authorization';
import { sessionScope } from '../sessions/scope';
import { specScope } from '../specs';
import type { NotificationStore } from './store';

export interface NotificationAuthorizationDependencies {
  readonly authMode: 'required' | 'none';
  readonly localUserId?: string;
  readonly projectId: () => string | undefined;
  readonly authorizePrincipal: (principal: string) => RequestAuthorization | undefined;
}

export function isCategoryEnabled(
  prefs: NotificationPreferences,
  category: NotificationCategory,
): boolean {
  switch (category) {
    case 'agent-attention':
      return prefs.agentAttention;
    case 'automation-attention':
      return prefs.automationAttention;
    case 'manual-step-finished':
      return prefs.manualStepFinished;
    case 'automation-completed':
      return prefs.automationCompleted;
  }
}

export function resolveNotificationPrincipals(
  deps: NotificationAuthorizationDependencies,
  initiator?: string,
): string[] {
  if (initiator) {
    return [initiator];
  }

  if (deps.authMode === 'none') {
    return [deps.localUserId ?? TRUSTED_LOCAL_SUBJECT];
  }

  return [];
}

export function canPrincipalViewSpec(
  deps: NotificationAuthorizationDependencies,
  principal: string,
  specId: string,
): { readonly allowed: boolean; readonly canViewProviderLimits: boolean } {
  const authz = deps.authorizePrincipal(principal);
  if (!authz) {
    return { allowed: false, canViewProviderLimits: false };
  }

  const projectId = deps.projectId();
  if (!projectId) {
    return { allowed: false, canViewProviderLimits: false };
  }

  const allowed = authz.can({
    resource: SpecCapabilities,
    capability: SpecCapabilities.capabilities.View,
    scope: specScope(projectId, specId),
  });
  if (!allowed) {
    return { allowed: false, canViewProviderLimits: false };
  }

  const canViewProviderLimits = authz.can({
    resource: SessionCapabilities,
    capability: SessionCapabilities.capabilities.ViewProviderLimits,
    scope: { projectId, specId },
  });

  return { allowed: true, canViewProviderLimits };
}

export function canPrincipalViewSession(
  deps: NotificationAuthorizationDependencies,
  principal: string,
  sessionId?: string,
  specId?: string,
): boolean {
  const authz = deps.authorizePrincipal(principal);
  if (!authz) {
    return false;
  }

  const projectId = deps.projectId();
  if (!projectId) {
    return false;
  }

  if (sessionId) {
    return authz.can({
      resource: SessionCapabilities,
      capability: SessionCapabilities.capabilities.View,
      scope: sessionScope(
        {
          projectId,
          sessionId,
          ...(specId ? { specId } : {}),
        },
        SessionCapabilities.capabilities.View,
      ),
    });
  }

  return authz.hasCapabilityInAnyScope({
    resource: SessionCapabilities,
    capability: SessionCapabilities.capabilities.View,
  });
}

export function shouldDeliverToPrincipal(
  store: NotificationStore,
  principal: string,
  category: NotificationCategory,
): boolean {
  if (!store.hasAnySubscription(principal)) {
    return false;
  }

  const prefs = store.getPreferences(principal);

  return isCategoryEnabled(prefs, category);
}
