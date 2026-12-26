import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { DecisionFacts } from '@nevo/specflow-contracts/workflow';
import {
  briefReason,
  carrierRowText,
  ownerMoveOf,
  startsAskingAgent,
  useAgentNotes,
} from '../../../notes/read-model';
import type { NoteAction } from '../../../../app/navigation/noteAction';
import { useOpenSession } from '../agent/useOpenSession';
import { StartFailure } from '../decisions/StartFailure';
import { useCarryOutDecision } from '../decisions/useCarryOutDecision';
import type { AttentionEntry } from './AttentionWorkRow';
import type { DecisionInNow } from './DecisionRow';
import type { RowCommand } from './TaskWorkRow';

type DecidedRequest = DecisionFacts['requests'][number];

/** In Needs you only what the owner can do something about now. */
function groupOf({ carrier }: DecidedRequest, held: boolean): DecisionInNow['group'] {
  if (carrier.kind === 'session') {
    return carrier.state === 'asks' ? 'needs-you' : 'in-progress';
  }

  const move = ownerMoveOf(carrier, held);

  return move === 'start' || move === 'change' ? 'needs-you' : 'next';
}

/**
 * The Specification's decision requests in Now. A decided one has its own row, where the one who
 * carries it out puts it: an agent that works on it, automation or a step that will, or the owner who
 * starts an agent, once they can. One an agent gave back says why in its row in Needs you.
 */
export function useDecisionsInNow({
  specId,
  requests,
  attention,
  held,
  noteHref,
  onOpenNote,
}: {
  readonly specId: string;
  readonly requests: readonly DecidedRequest[];
  readonly attention: readonly AttentionEntry[];
  /** An agent works in the checkout: no other starts, and no decision can change. */
  readonly held: boolean;
  readonly noteHref?: ((noteId: string) => string) | undefined;
  readonly onOpenNote?: ((noteId: string, action?: NoteAction) => void) | undefined;
}): {
  readonly rows: readonly DecisionInNow[];
  /** The other rows: without a second one for a decided request. */
  readonly attention: readonly AttentionEntry[];
  /** The notes the rows name. */
  readonly shown: readonly string[];
  readonly dialog: ReactNode;
} {
  const { t } = useTranslation();
  const openSession = useOpenSession();
  const carryOut = useCarryOutDecision(specId, (noteId) =>
    requests.find((request) => request.noteId === noteId),
  );
  const waiting = attention.some(({ item }) => item.code === 'decision-required');
  const forOwner = requests.some(({ carrier }) => carrier.kind === 'owner');
  const notes = useAgentNotes(specId, waiting || forOwner);
  const entryOf = (noteId: string) => notes.entries.find((entry) => entry.note.id === noteId);

  const commandsOf = (request: DecidedRequest): readonly RowCommand[] => {
    const { noteId, title, decisionId, carrier } = request;
    const move = ownerMoveOf(carrier, held);
    const inNote = (
      id: string,
      action: NoteAction,
      label: string,
      inMenu: boolean,
    ): RowCommand[] =>
      onOpenNote
        ? [
            {
              id,
              label,
              onPress: () => onOpenNote(noteId, action),
              act: false,
              inMenu,
              ...(held
                ? { disabled: true, hint: t('agentNotes.decision.carrier.whenFinished') }
                : {}),
            },
          ]
        : [];
    const change = inNote(
      'change',
      'decide',
      t('agentNotes.decision.changeDecision'),
      move !== 'change',
    );
    const sessionOf = (sessionId: string | undefined, inMenu: boolean): RowCommand[] =>
      openSession && sessionId
        ? [
            {
              id: 'session',
              label: t('workflowExecution.nowGrammar.openSession'),
              onPress: () => openSession(sessionId),
              act: false,
              inMenu,
            },
          ]
        : [];
    if (carrier.kind === 'session') {
      return sessionOf(carrier.sessionId, false);
    }

    // The Session of the agent that ended without carrying the decision out.
    const ended = carrier.kind === 'owner' ? sessionOf(carrier.sessionId, true) : [];
    if (move === 'change') {
      return [...change, ...inNote('resolve', 'resolve', t('agentNotes.actions.resolve'), true)];
    }

    if (move !== 'start') {
      return [...change, ...ended];
    }

    const starting = carryOut.startingNoteId === noteId;
    const entry = entryOf(noteId);
    const agentKnown = entry
      ? startsAskingAgent(entry)
      : notes.isPending && !(carrier.kind === 'owner' && carrier.reason === 'no-agent');

    return [
      {
        id: 'run',
        label: starting
          ? t('workflowExecution.agent.submitting')
          : t(
              // Three dots only where the agent choice opens first.
              agentKnown
                ? 'workflowExecution.agent.submit'
                : 'workflowExecution.nowGrammar.runWithAgent',
            ),
        onPress: () =>
          carryOut.run({
            noteId,
            title,
            decisionId,
            agentKnown,
          }),
        act: true,
        // Which agent asked is in the note: without it the owner would be asked to choose one.
        disabled: starting || (entry === undefined && notes.isPending),
        busy: starting,
      },
      ...change,
      ...ended,
    ];
  };

  const shown = requests.map(({ noteId }) => noteId);
  const has = new Set(shown);
  const asking = new Set(
    requests.flatMap(({ carrier }) =>
      carrier.kind === 'session' && carrier.state === 'asks' ? [carrier.sessionId] : [],
    ),
  );

  return {
    rows: requests.map((request) => {
      const { noteId, title, carrier } = request;
      const failure = carryOut.failureOf(noteId);

      return {
        key: `decision:${noteId}`,
        group: groupOf(request, held),
        title,
        carrier,
        text: carrierRowText(t, { carrier, held }),
        commands: commandsOf(request),
        ...(noteHref && onOpenNote
          ? { open: { href: noteHref(noteId), onOpen: () => onOpenNote(noteId) } }
          : {}),
        ...(failure ? { notice: <StartFailure error={failure} /> } : {}),
      };
    }),
    attention: attention.flatMap((entry) => {
      const { code, targetId, notes: named = [] } = entry.item;
      // Its question is in the row of the decision.
      if (code === 'session-input' && targetId && asking.has(targetId)) {
        return [];
      }

      if (code === 'decision-unexecuted' && named.every(({ noteId }) => has.has(noteId))) {
        return [];
      }

      const [first, ...others] = code === 'decision-required' ? named : [];
      const asked = first && entryOf(first.noteId)?.state.decision?.escalation;

      return asked?.givenBack
        ? [
            {
              ...entry,
              line: [
                t('agentNotes.decision.carrier.row.givenBack', {
                  reason: briefReason(asked.reason),
                }),
                ...(others.length > 0
                  ? [t('agentNotes.decision.carrier.row.more', { count: others.length })]
                  : []),
              ].join(' · '),
            },
          ]
        : [entry];
    }),
    shown,
    dialog: carryOut.dialog,
  };
}
