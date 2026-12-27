import { SessionCapabilities, SessionListLimits } from '@nevo/specflow-contracts/sessions';

import type { RequestAuthorization } from '../../auth';
import type { SessionsRuntime } from '../feature';
import type { SessionIdentity } from '../persistence/protocol';
import { sessionScope } from '../scope';

/** Those of `sessionIds` the caller may view, standalone Sessions included, in their order. */
export type ViewableSessions = (
  authz: Pick<RequestAuthorization, 'can'>,
  sessionIds: readonly string[],
) => Promise<readonly string[]>;

/** Reads the Session store; a Runtime without managed Sessions can open none. */
export function storeViewableSessions(sessions: SessionsRuntime): ViewableSessions {
  return async (authz, sessionIds) => {
    const unique = [...new Set(sessionIds)].slice(0, SessionListLimits.scanBudget);
    if (!sessions.coordinator || unique.length === 0) {
      return [];
    }

    const capability = SessionCapabilities.capabilities.View;
    const identities = await sessions.coordinator.store.call<SessionIdentity[]>({
      op: 'identities',
      sessionIds: unique,
    });
    const viewable = new Set(
      identities
        .filter((identity) =>
          authz.can({
            resource: SessionCapabilities,
            capability,
            scope: sessionScope(identity, capability),
          }),
        )
        .map(({ sessionId }) => sessionId),
    );

    return unique.filter((id) => viewable.has(id));
  };
}
