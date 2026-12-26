import type { AutomationCause } from '@nevo/specflow-contracts/automation';
import type { AutomationTurn, OpenAgentAttempt } from '@nevo/specflow-engine';

import type { AutomationAgents } from './dependencies';
import { endCause } from './start';

/** The open attempts with what their agents do, from the Sessions. */
export interface Turns {
  readonly states: ReadonlyMap<string, AutomationTurn>;
  readonly ends: ReadonlyMap<string, AutomationCause>;
  /** Attempts whose first Turn was never sent. */
  readonly unsent: ReadonlySet<string>;
  /** An attempt whose Turn is being sent now. It counts as working, but its start may still fail. */
  readonly starting?: string;
  /** An attempt ended while they were read, so what they say is about another state of the run. */
  readonly outdated: boolean;
}

export async function turnsOf(
  agents: Pick<AutomationAgents, 'turnActivity'>,
  open: readonly OpenAgentAttempt[],
): Promise<Turns> {
  const states = new Map<string, AutomationTurn>();
  const ends = new Map<string, AutomationCause>();
  const unsent = new Set<string>();
  let starting: string | undefined;
  let outdated = false;
  for (const { attemptId, subject, step, attempt } of open) {
    if (attemptId === undefined) {
      continue;
    }

    const turn = await agents.turnActivity(subject, { waiting: true });
    if (turn?.step !== step || turn.attempt !== attempt) {
      outdated = true;
      continue;
    }

    if (turn.turn === 'working' || turn.turn === 'stopping' || turn.applying) {
      states.set(attemptId, turn.waitingForOwner ? 'asks' : 'working');
      if (turn.starting) {
        starting = attemptId;
      }
    } else if (turn.waitingForOwner && turn.turn === 'ended') {
      // The owner has not answered the change of its Task it asked for (ADR 0026 D24).
      states.set(attemptId, 'asks');
    } else if (turn.turn !== 'unknown' && turn.turn !== 'unrecorded') {
      states.set(attemptId, 'ended');
      ends.set(attemptId, endCause(turn));
      if (!turn.end && turn.endedAt === undefined) {
        unsent.add(attemptId);
      }
    }
  }

  return { states, ends, unsent, outdated, ...(starting !== undefined ? { starting } : {}) };
}
