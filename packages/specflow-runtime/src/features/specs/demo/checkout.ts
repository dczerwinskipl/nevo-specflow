import type { WorkspaceCheckout } from '@nevo/specflow-contracts/specs/workspace';

import type { DemoState } from '../../../demo/state';
import { seededSpecWorkspace, type DemoRegistry } from './seed';

/** The registry row a demo Specification is bound to, as the reads of its checkout need it. */
export interface DemoSpecCheckout {
  /** As the workspace read of a project gives it. */
  readonly registered: WorkspaceCheckout;
  /** Absent on a detached HEAD. */
  readonly branch?: string;
}

/** `undefined` for a checkout that is unavailable, as for a project's. */
export function demoSpecCheckout(
  { workspaces, integrationTargetBranch }: DemoRegistry,
  specifications: DemoState['specifications'],
  specId: string,
): DemoSpecCheckout | undefined {
  const workspaceId = specifications.get(specId)?.workspaceId ?? seededSpecWorkspace(specId);
  const workspace = workspaces.find((entry) => entry.workspaceId === workspaceId);
  if (workspace === undefined || workspace.state === 'unavailable') {
    return undefined;
  }

  const { kind, branch, integrationDestination: pinned } = workspace;
  const integration = pinned?.branch ?? integrationTargetBranch;

  return {
    registered: {
      kind,
      ...(kind === 'linked' && branch !== undefined ? { createdBranch: branch } : {}),
      ...(integration
        ? { integrationBranch: { branch: integration, source: pinned ? 'pinned' : 'configured' } }
        : {}),
    },
    ...(branch !== undefined ? { branch } : {}),
  };
}
