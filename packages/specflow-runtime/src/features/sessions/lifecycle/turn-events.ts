import type { TurnOutcome } from '@nevo/specflow-contracts/sessions';

import type { EventPublisher } from '../../../events';
import type { SessionEvents, SessionTurn } from '../events';

/**
 * Says each change of a Turn once. An unknown outcome can be settled from several places (the end of the
 * Turn itself, the retry while the project is busy, Check outcome, startup): whoever settles it calls
 * `settled`, and while the Turn is still ending its own `ended` says it.
 */
export function createTurnEvents(
  events: EventPublisher<SessionEvents>,
  read: {
    /** The recorded outcome of the Turn; `undefined` while it is unknown. */
    outcome(turn: SessionTurn): Promise<TurnOutcome | undefined>;
    /** The Specification of the Session, for a Turn an earlier Runtime started. */
    specOf(sessionId: string): Promise<string | undefined>;
  },
) {
  /** The Turns that are ending, with an outcome settled meanwhile. */
  const ending = new Map<string, TurnOutcome | undefined>();
  /** The Turns said to have an unknown outcome, by their id. */
  const unknown = new Map<string, SessionTurn>();

  return {
    started: (turn: SessionTurn) => events.emit('session.turn-started', turn),
    asks: (turn: SessionTurn) => events.emit('session.turn-asks', turn),
    /** The execution of the Turn is over; `ended` follows. */
    ending(turnId: string): void {
      ending.set(turnId, undefined);
    },
    /** Nothing of the Turn runs any more. */
    async ended(turn: SessionTurn): Promise<void> {
      const recorded = await read.outcome(turn).catch(() => undefined);
      const outcome = ending.get(turn.turnId) ?? recorded;
      ending.delete(turn.turnId);
      if (outcome === undefined) {
        unknown.set(turn.turnId, turn);
      }

      events.emit('session.turn-ended', { ...turn, outcome: outcome ?? 'unknown' });
    },
    /** The unknown outcome of a Turn was settled now. */
    async settled(
      { sessionId, turnId }: Pick<SessionTurn, 'sessionId' | 'turnId'>,
      outcome: TurnOutcome,
    ): Promise<void> {
      if (ending.has(turnId)) {
        ending.set(turnId, outcome);

        return;
      }

      const known = unknown.get(turnId);
      unknown.delete(turnId);
      const specId = known ? known.specId : await read.specOf(sessionId).catch(() => undefined);
      events.emit('session.turn-ended', {
        ...(known ?? { sessionId, turnId, ...(specId !== undefined ? { specId } : {}) }),
        outcome,
      });
    },
  };
}
