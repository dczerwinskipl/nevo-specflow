import type { ActionProjection, AgentOption } from '@nevo/specflow-engine';

function optionWithout<T extends AgentOption>(option: T): T {
  if (!option.session?.candidates) {
    return option;
  }

  const { candidates: _candidates, ...session } = option.session;

  return { ...option, session };
}

/**
 * The projection without the Session candidates the Engine gives only the Runtime
 * (`SessionOptions.candidates`): what the actions route serves, whatever the position is and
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
