import type { WorkspaceAttention } from '@nevo/specflow-contracts/specs/workspace';
import { SessionCapabilities } from '@nevo/specflow-contracts/sessions';

import type { RequestAuthorization } from '../../../auth';
import { sessionScope, type SessionScopeIdentity } from '../../../sessions';
import { workflowAttentionSignal } from '../repository/engine-repository';
import type { CurrentSpecRecord } from '../repository/model';

/**
 * The Sessions of one Specification that wait for the owner's input (a question or a permission
 * an agent asked), as its Overview's Requires attention lists them, with the identity of each.
 */
export interface OverviewSessionInput {
  readonly attention: readonly WorkspaceAttention[];
  readonly identities: readonly SessionScopeIdentity[];
}

/** The Sessions owner's reading of one Specification; `undefined` when it cannot answer. */
export type OverviewSessionInputSource = (
  specId: string,
) => Promise<OverviewSessionInput | undefined>;

/** The items the caller may see: a Session of this Specification they may view, as the Overview. */
export function permittedSessionInput(
  specId: string,
  input: OverviewSessionInput,
  authorization: RequestAuthorization,
): WorkspaceAttention[] {
  const owners = new Map(input.identities.map((identity) => [identity.sessionId, identity]));

  return input.attention.filter((item) => {
    const owner = item.targetId ? owners.get(item.targetId) : undefined;

    return (
      owner?.specId === specId &&
      authorization.can({
        resource: SessionCapabilities,
        capability: SessionCapabilities.capabilities.View,
        scope: sessionScope(owner, SessionCapabilities.capabilities.View),
      })
    );
  });
}

/**
 * A list row with the Sessions that wait for the owner's input added to its Requires attention, as
 * the Overview composes it (dogfood round 5, D9): the count is the workflow's items and these
 * together, and the first item is the one the Overview lists first (by priority: a broken Task,
 * then a Session that waits for input, then the workflow's other items). A row whose workflow
 * cannot be read stays as it is. Pure.
 */
export function withSessionInput(
  spec: CurrentSpecRecord,
  waiting: readonly WorkspaceAttention[],
): CurrentSpecRecord {
  const first = waiting[0];
  if (!first || spec.signals === null || spec.workflow === null) {
    return spec;
  }

  const workflow = spec.signals.find((signal) => signal.id === 'workflow-attention');
  const signal = workflowAttentionSignal(spec.id, (workflow?.count ?? 0) + waiting.length)!;

  return {
    ...spec,
    attention: spec.attention?.first.priority === 'critical' ? spec.attention : { first },
    signals: [...spec.signals.filter((entry) => entry !== workflow), signal],
  };
}
