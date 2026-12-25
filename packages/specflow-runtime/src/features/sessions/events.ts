import type { TurnOutcome } from '@nevo/specflow-contracts/sessions';

/** The Turn an event is about, with what it is bound to as far as Sessions know it. Never its texts. */
export interface SessionTurn {
  readonly sessionId: string;
  readonly turnId: string;
  readonly specId?: string;
  /** The Task whose step the Turn works on. */
  readonly taskId?: string;
  /** The agent attempt the Turn belongs to. */
  readonly attemptId?: string;
}

/** What Sessions say. A receiver reads the state again: an event can be late, and it can be lost. */
export interface SessionEvents {
  'session.turn-started': SessionTurn;
  /** Its agent asks the owner a question or for a permission. */
  'session.turn-asks': SessionTurn;
  /**
   * The Turn ended completely: its claim is settled and its Session takes the next Turn, or its outcome
   * is `unknown`: nothing proves it yet, or it could not be read just then. Comes a second time only
   * after `unknown`, when an unproven outcome was settled later.
   */
  'session.turn-ended': SessionTurn & { readonly outcome: TurnOutcome | 'unknown' };
}
