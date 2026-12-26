import type { SpecificationWorkspaceResponse } from '@nevo/specflow-contracts/specs/workspace';
import { withoutLimitCause } from '../../sessions';
import { WORKSPACE_ACTIVITY_LIMIT } from './activity';

/**
 * A single policy for all Session references. Sources must mark generic
 * Session-owned activity with relatedSessionId; unbound Session events are dropped. Without
 * `viewLimits`, an agent its provider's limit stopped is one that ended with an error.
 */
export function authorizeSessionReferences(
  data: SpecificationWorkspaceResponse,
  canReadSession: (sessionId: string) => boolean,
  viewLimits: boolean,
): SpecificationWorkspaceResponse {
  const sections = data.sections;
  const sessions = sections.sessions;
  const sourceSessions = sessions.state === 'available' ? sessions.data.items : [];
  const permitted = sourceSessions.filter((item) => canReadSession(item.id));
  const visibleSessionIds = new Set(permitted.map((item) => item.id));
  const isAllowed = (id: string | undefined) => id !== undefined && canReadSession(id);
  // Session-targeted Attention can arrive through any domain-owned section.
  // Authorization must follow the referenced resource, not the section container.
  const visibleAttention = <T extends { kind: string; targetId?: string }>(items: readonly T[]) =>
    items.filter((item) => item.kind !== 'session' || isAllowed(item.targetId));
  const activity = sections.activity;

  return {
    ...data,
    ...(data.recommendedSessionId && visibleSessionIds.has(data.recommendedSessionId)
      ? { recommendedSessionId: data.recommendedSessionId }
      : { recommendedSessionId: undefined }),
    specification: {
      ...data.specification,
      attention: visibleAttention(data.specification.attention),
    },
    sections: {
      ...sections,
      tasks:
        sections.tasks.state === 'available'
          ? {
              state: 'available',
              data: {
                ...sections.tasks.data,
                attention: visibleAttention(sections.tasks.data.attention),
                // A Session the caller may not view is neither linked nor said to wait.
                activeWorks: sections.tasks.data.activeWorks.map((active) => {
                  const work =
                    active.stop && !viewLimits
                      ? { ...active, stop: withoutLimitCause(active.stop) }
                      : active;
                  if (!work.sessionId || isAllowed(work.sessionId)) {
                    return work;
                  }

                  const { sessionId: _hidden, ...visible } = work;
                  if (visible.state !== 'waiting-for-owner') {
                    return visible;
                  }

                  const { turnEnded: _ended, ...rest } = visible;

                  return { ...rest, state: 'working' as const, needsOwner: false };
                }),
                // The result stays; only the Session the caller may not view is not linked.
                recentResults: {
                  ...sections.tasks.data.recentResults,
                  items: sections.tasks.data.recentResults.items.map((item) => {
                    if (!item.sessionId || isAllowed(item.sessionId)) {
                      return item;
                    }

                    const { sessionId: _hidden, ...visible } = item;

                    return visible;
                  }),
                },
              },
            }
          : sections.tasks,
      repository:
        sections.repository.state === 'available'
          ? {
              state: 'available',
              data: {
                ...sections.repository.data,
                attention: visibleAttention(sections.repository.data.attention),
              },
            }
          : sections.repository,
      sessions:
        sessions.state !== 'available'
          ? sessions
          : permitted.length === 0 && sourceSessions.length > 0
            ? { state: 'forbidden' }
            : {
                state: 'available',
                data: {
                  ...sessions.data,
                  items: permitted,
                  attention: visibleAttention(sessions.data.attention),
                },
              },
      activity:
        activity.state === 'available'
          ? {
              state: 'available',
              data: {
                // The bound counts what the caller may see, so hidden Sessions never shorten it.
                items: activity.data.items
                  .filter((item) =>
                    item.kind === 'session'
                      ? isAllowed(item.targetId) &&
                        (!item.relatedSessionId || isAllowed(item.relatedSessionId))
                      : !item.relatedSessionId || isAllowed(item.relatedSessionId),
                  )
                  .slice(0, WORKSPACE_ACTIVITY_LIMIT),
              },
            }
          : activity,
    },
  };
}
