import type { ActionProjection, AgentOption } from '@nevo/specflow-engine';

function optionWithout<T extends AgentOption>(option: T): T {
  if (!option.session) {
    return option;
  }

  const { candidates: _candidates, facts: _facts, ...session } = option.session;

  return { ...option, session };
}

/**
 * The projection without what the Engine gives only the Runtime to choose the default from (the
 * Session candidates and the recommendation facts, `SessionOptions`): what the actions route serves, whatever the position is and
 * whether or not an agent can run (the demo).
 */
export function withoutSessionCandidates(projection: ActionProjection): ActionProjection {
  const { position, actions } = projection;
  const hand = actions.handToAgent;

  return {
    ...projection,
    position:
      'next' in position && position.next
        ? { ...position, next: { ...position.next, agent: optionWithout(position.next.agent) } }
        : position,
    ...(hand
      ? { actions: { ...actions, handToAgent: { ...hand, agent: optionWithout(hand.agent) } } }
      : {}),
  };
}
