import { SessionCapabilities } from '@nevo/specflow-contracts/sessions';
import { SpecCapabilities } from '@nevo/specflow-contracts/specs';

import type { RequestAuthorization } from '../auth';
import { canStartSession, requireStartSession } from '../sessions';
import { specScope } from '../specs';

/** Decides for the Specification, starts a Session in it and lets that Session write. */
const checks = (projectId: string | undefined, specId: string) =>
  [
    {
      resource: SpecCapabilities,
      capability: SpecCapabilities.capabilities.Manage,
      scope: specScope(projectId, specId),
    },
    {
      resource: SessionCapabilities,
      capability: SessionCapabilities.capabilities.ExecuteWrite,
      scope: (projectId !== undefined ? { projectId } : {}) as Readonly<Record<string, string>>,
    },
  ] as const;

export function mayCarryOut(
  authz: RequestAuthorization,
  projectId: string | undefined,
  specId: string,
): boolean {
  const [manage, write] = checks(projectId, specId);

  return authz.can(manage) && authz.can(write) && canStartSession(authz, projectId, specId);
}

export function requireCarryOut(
  authz: RequestAuthorization,
  projectId: string | undefined,
  specId: string,
): void {
  const [manage, write] = checks(projectId, specId);
  authz.require(manage);
  authz.require(write);
  requireStartSession(authz, projectId, specId);
}
