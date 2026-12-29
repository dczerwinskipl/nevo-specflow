import type { AgentNoteEntry, DecisionCarrier } from '@nevo/specflow-contracts/documents';

import type { DecisionExecutor } from './decision-facts';

/** The last Session started to carry a decision out, as the Runtime knows it. */
export interface DecisionTry {
  /** `refused`: its agent could not be started. `ended`: also when nobody knows whether it still works. */
  readonly state: 'working' | 'asks' | 'ended' | 'refused';
  readonly startedBy: 'automation' | 'owner';
  readonly sessionId: string;
  readonly provider: string;
  readonly startedAt: string;
}

/** What only the Runtime knows about carrying decisions out. */
export interface DecisionAutomation {
  /** `unreadable`: what automation saved cannot be read, so it starts nothing. */
  readonly state: 'on' | 'paused' | 'off' | 'unreadable';
  /** The Tasks automation runs while it is on; the owner may start another one themselves. */
  readonly tasks?: readonly string[];
  /** By decision (`decide` event id). */
  readonly tries: ReadonlyMap<string, DecisionTry>;
}

/** The agent that carries a decision out: the one that asked last, else the one that wrote the note. */
export function carryOutAgentOf({
  note,
  events,
}: Pick<AgentNoteEntry, 'note' | 'events'>): AgentNoteEntry['note']['actor'] {
  return events.findLast((event) => event.change.kind === 'escalate')?.actor ?? note.actor;
}

export interface CarrierContext {
  /** `decisionExecutorOf`; absent when the workflow does not say who carries a decision out. */
  readonly executor?: DecisionExecutor;
  /** Absent where nothing is known about automation. */
  readonly automation?: DecisionAutomation;
}

/**
 * Who carries out a decision: the one rule behind `carrier`. Without `decision`, a decision in place
 * that is still to be made. A step of the workflow goes before a Session of its own.
 */
export function decisionCarrierOf(
  { executor, automation }: CarrierContext,
  {
    decision,
    hasAgent = true,
  }: {
    readonly decision?: { readonly eventId: string; readonly inPlace: boolean };
    readonly hasAgent?: boolean;
  } = {},
): DecisionCarrier | undefined {
  if (executor === undefined) {
    return undefined;
  }

  const made = decision && automation?.tries.get(decision.eventId);
  if (made?.state === 'working' || made?.state === 'asks') {
    const { state, startedBy, sessionId, provider, startedAt } = made;

    return { kind: 'session', state, startedBy, sessionId, provider, startedAt };
  }

  if (executor.kind === 'step') {
    return { kind: 'step', step: executor.step, title: executor.title };
  }

  if (made !== undefined) {
    return made.state === 'refused'
      ? { kind: 'owner', reason: 'no-agent' }
      : { kind: 'owner', reason: 'not-carried-out', sessionId: made.sessionId };
  }

  if (executor.held !== undefined) {
    const { reason, step, title } = executor.held;

    return { kind: 'owner', reason, step, title };
  }

  if (automation === undefined || decision?.inPlace === false) {
    return { kind: 'owner', reason: 'no-step' };
  }

  if (automation.state !== 'on') {
    return { kind: 'owner', reason: `automation-${automation.state}` };
  }

  return hasAgent ? { kind: 'automation' } : { kind: 'owner', reason: 'no-agent' };
}

/**
 * Whether carrying a decision out waits for the owner to do something about it. While the step the run is
 * at waits for their confirmation or for a person, that step asks, not the decision.
 */
export const asksOwnerToCarryOut = (carrier: DecisionCarrier | undefined): boolean =>
  carrier?.kind === 'owner' &&
  carrier.reason !== 'awaiting-confirmation' &&
  carrier.reason !== 'person-working';

/**
 * Whether the owner may decide the request in place, or change that decision, while an agent holds the
 * checkout (ADR 0034): nobody started on it. A step an agent works on now carries it out itself, so
 * that agent must not read two decisions; a Task that works on it (`plan`) likewise.
 */
export function decidableWhileAgentWorks(
  { decision, plan }: AgentNoteEntry['state'],
  { executor, automation }: CarrierContext,
): boolean {
  if (
    decision?.phase === undefined ||
    plan !== undefined ||
    executor === undefined ||
    (executor.kind === 'step' && executor.active === true)
  ) {
    return false;
  }

  const made = decision.current ? [decision.current.eventId] : (decision.conflict?.decisions ?? []);

  // A decision that was made may have been started on: only the Runtime knows that it was not.
  return made.every((id) => {
    const tried = automation?.tries.get(id);

    return automation !== undefined && (tried === undefined || tried.state === 'refused');
  });
}

/** The entry with `state.decision.carrier` and `whileAgentWorks` while its request is open. */
export function withCarrier(entry: AgentNoteEntry, context: CarrierContext): AgentNoteEntry {
  const { decision, diverged } = entry.state;
  if (decision?.phase === undefined) {
    return entry;
  }

  const carrier = decisionCarrierOf(context, {
    ...(decision.current !== undefined
      ? {
          decision: {
            eventId: decision.current.eventId,
            // What the owner decided is not certain while the history is forked.
            inPlace: decision.current.route.kind === 'in-place' && diverged === undefined,
          },
        }
      : {}),
    hasAgent: carryOutAgentOf(entry) !== undefined,
  });

  return carrier === undefined
    ? entry
    : {
        ...entry,
        state: {
          ...entry.state,
          decision: {
            ...decision,
            carrier,
            ...(decidableWhileAgentWorks(entry.state, context)
              ? { whileAgentWorks: true as const }
              : {}),
          },
        },
      };
}
