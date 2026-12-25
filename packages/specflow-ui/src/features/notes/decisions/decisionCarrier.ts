import type { TFunction } from 'i18next';
import type { AgentNoteEntry, DecisionCarrier } from '@nevo/specflow-contracts/documents';

/** Everything a carrier's words depend on. */
export interface DecisionCarrierWords {
  readonly carrier: DecisionCarrier;
  /** An agent works in the checkout: another one cannot be started now. */
  readonly held?: boolean;
}

/** One line in a list or on the Overview: that it is decided, and who carries it out. */
export function carrierRowText(t: TFunction, { carrier, held = false }: DecisionCarrierWords) {
  switch (carrier.kind) {
    case 'automation':
      return t('agentNotes.decision.carrier.row.automation');
    case 'step':
      return t('agentNotes.decision.carrier.row.step', { step: carrier.title });
    case 'session':
      return t(
        carrier.state === 'asks'
          ? 'agentNotes.decision.carrier.row.asks'
          : 'agentNotes.decision.carrier.row.working',
      );
    case 'owner':
      return t(
        held
          ? 'agentNotes.decision.carrier.row.held'
          : carrier.reason === 'not-carried-out'
            ? 'agentNotes.decision.carrier.row.notCarriedOut'
            : 'agentNotes.decision.carrier.row.start',
      );
  }
}

/** The one sentence of the note's details; none when "Run with agent…" says it all. */
export function carrierNoteText(
  t: TFunction,
  { carrier, held = false }: DecisionCarrierWords,
): string | undefined {
  switch (carrier.kind) {
    case 'automation':
      return t('agentNotes.decision.carrier.note.automation');
    case 'step':
      return t('agentNotes.decision.carrier.note.step', { step: carrier.title });
    case 'session':
      return t(
        carrier.state === 'asks'
          ? 'agentNotes.decision.carrier.note.asks'
          : 'agentNotes.decision.carrier.note.working',
      );
    case 'owner':
      return held
        ? t('agentNotes.decision.carrier.note.held')
        : carrier.reason === 'not-carried-out'
          ? t('agentNotes.decision.carrier.note.notCarriedOut')
          : undefined;
  }
}

/**
 * Whether the agent that asked can carry the decision out without the owner choosing one: the Runtime
 * takes the agent of the last request, else the one that wrote the note. None is known for the
 * owner's own request, or it could not be started (`no-agent`).
 */
export function startsAskingAgent({ note, state, events }: AgentNoteEntry): boolean {
  const carrier = state.decision?.carrier;
  if (carrier?.kind === 'owner' && carrier.reason === 'no-agent') {
    return false;
  }

  const asked = events.findLast((event) => event.change.kind === 'escalate');

  return (asked?.actor ?? note.actor) !== undefined;
}

const BRIEF_MAX = 120;

/** A reason of any length as part of one line: its first sentence, cut between words. */
export function briefReason(reason: string): string {
  const [line = ''] = reason.trim().split(/\r?\n/);
  const [sentence = line] = line.split(/(?<=[.!?])\s+/);
  const plain = sentence.replace(/\.$/, '');
  if (plain.length <= BRIEF_MAX) {
    return plain;
  }

  const head = plain.slice(0, BRIEF_MAX);

  return `${head.slice(0, head.lastIndexOf(' ') + 1 || BRIEF_MAX).trimEnd()}…`;
}
