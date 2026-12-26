import type { TFunction } from 'i18next';
import type { AgentNoteEntry, DecisionCarrier } from '@nevo/specflow-contracts/documents';

/** Everything a carrier's words depend on. */
interface DecisionCarrierWords {
  readonly carrier: DecisionCarrier;
  /** An agent works in the checkout: another one cannot be started now. */
  readonly held?: boolean;
}

/**
 * An agent works in the checkout and the request can be neither decided nor its decision changed: the
 * Runtime says which ones can (`whileAgentWorks`). Any other change of a note waits for the agent.
 */
export const decidingHeld = (
  decision: AgentNoteEntry['state']['decision'],
  held: boolean,
): boolean => held && decision?.whileAgentWorks !== true;

/**
 * What the owner can do now with a decision left to them: start an agent, or, where none can carry it
 * out, decide again. Nothing (`wait`) until a step ends, or while another agent works; deciding again
 * may be possible even then (`decideHeld`).
 */
export function ownerMoveOf(
  carrier: DecisionCarrier | undefined,
  held: boolean,
  decideHeld = held,
): 'start' | 'change' | 'wait' | undefined {
  if (carrier?.kind !== 'owner') {
    return undefined;
  }

  switch (carrier.reason) {
    case 'awaiting-confirmation':
    case 'person-working':
      return 'wait';
    case 'no-step':
      return decideHeld ? 'wait' : 'change';
    default:
      return held ? 'wait' : 'start';
  }
}

/** Why no agent can be started, whoever works in the checkout. */
function notStartableText(
  t: TFunction,
  { reason, step = '', title = step }: Extract<DecisionCarrier, { kind: 'owner' }>,
): string | undefined {
  switch (reason) {
    case 'awaiting-confirmation':
      return t('agentNotes.decision.carrier.row.awaitingConfirmation', { step: title });
    case 'person-working':
      return t('agentNotes.decision.carrier.row.personWorking', { step: title });
    case 'no-step':
      return t('agentNotes.decision.carrier.row.noStep');
    default:
      return undefined;
  }
}

/** `no-agent`: none is known, or none could be started. Either way the owner chooses one. */
function startRowKey(reason: Extract<DecisionCarrier, { kind: 'owner' }>['reason']) {
  switch (reason) {
    case 'not-carried-out':
      return 'notCarriedOut';
    case 'no-agent':
      return 'chooseAgent';
    default:
      return 'start';
  }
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
      return (
        notStartableText(t, carrier) ??
        t(`agentNotes.decision.carrier.row.${held ? 'held' : startRowKey(carrier.reason)}`)
      );
  }
}

/** The one sentence of the note's details; none when "Run with agent" says it all. */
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
      return (
        notStartableText(t, carrier) ??
        (held
          ? t('agentNotes.decision.carrier.note.held')
          : carrier.reason === 'not-carried-out'
            ? t('agentNotes.decision.carrier.note.notCarriedOut')
            : carrier.reason === 'no-agent'
              ? t('agentNotes.decision.carrier.note.chooseAgent')
              : undefined)
      );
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
