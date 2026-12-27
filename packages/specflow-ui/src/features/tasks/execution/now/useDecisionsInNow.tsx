import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { DecisionFacts } from '@nevo/specflow-contracts/workflow';
import {
  briefReason,
  carrierRowText,
  decidingHeld,
  ownerMoveOf,
  startsAskingAgent,
  useAgentNotes,
} from '../../../notes/read-model';
import type { NoteAction } from '../../../../app/navigation/noteAction';
import { useOpenSession } from '../agent/useOpenSession';
import { StartFailure } from '../decisions/StartFailure';
import { useCarryOutDecision } from '../decisions/useCarryOutDecision';
import type { AttentionEntry } from './AttentionWorkRow';
import { DECISION_REQUIRED, decisionRequiredEntry } from './decisionRequiredEntry';
import type { DecisionInNow } from './DecisionRow';
import type { RowCommand } from './TaskWorkRow';

type DecidedRequest = DecisionFacts['requests'][number];

/** In Needs you only what the owner can do something about now. */
function groupOf(
  { carrier }: DecidedRequest,
  held: boolean,
  decideHeld: boolean,
): DecisionInNow['group'] {
  if (carrier.kind === 'session') {
    return carrier.state === 'asks' ? 'needs-you' : 'in-progress';
  }

  const move = ownerMoveOf(carrier, held, decideHeld);

  return move === 'start' || move === 'change' ? 'needs-you' : 'next';
}

/**
 * The requests that are no longer decided, until the workspace, a read of its own, is read after them
 * and names those that wait for the owner again. `requests` keeps its identity while it is the same.
 */
function useLeftRequests(
  requests: readonly DecidedRequest[],
  readAt: number,
): readonly DecidedRequest[] {
  const [seen, setSeen] = useState({ requests, readAt, left: [] as readonly DecidedRequest[] });
  if (seen.requests === requests && seen.readAt === readAt) {
    return seen.left;
  }

  const now = new Set(requests.map(({ noteId }) => noteId));
  const left =
    seen.readAt === readAt
      ? [...seen.left, ...seen.requests].filter(({ noteId }) => !now.has(noteId))
      : [];
  setSeen({ requests, readAt, left });

  return left;
}

/**
 * The Specification's decision requests in Now. A decided one has its own row, where the one who
 * carries it out puts it: an agent that works on it, automation or a step that will, or the owner who
 * starts an agent, once they can. One an agent gave back says why in its row in Needs you.
 *
 * The decided requests and the attention items are separate reads: until both show a change, each
 * request still has exactly one row.
 */
export function useDecisionsInNow({
  specId,
  requests,
  attention,
  readAt,
  held,
  noteHref,
  onOpenNote,
}: {
  readonly specId: string;
  readonly requests: readonly DecidedRequest[];
  readonly attention: readonly AttentionEntry[];
  /** When the workspace, which `attention` comes from, was read. */
  readonly readAt: number;
  /** An agent works in the checkout: no other starts, and a decision can change only where its note says so. */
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
  const left = useLeftRequests(requests, readAt);
  // While an agent works, its note says whether a decision can change.
  const notes = useAgentNotes(
    specId,
    waiting || forOwner || left.length > 0 || (held && requests.length > 0),
  );
  const entryOf = (noteId: string) => notes.entries.find((entry) => entry.note.id === noteId);

  const decideHeldOf = (noteId: string) => decidingHeld(entryOf(noteId)?.state.decision, held);

  const commandsOf = (request: DecidedRequest): readonly RowCommand[] => {
    const { noteId, title, decisionId, carrier } = request;
    const decideHeld = decideHeldOf(noteId);
    const move = ownerMoveOf(carrier, held, decideHeld);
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
              ...((action === 'decide' ? decideHeld : held)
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

  const has = new Set(requests.map(({ noteId }) => noteId));
  const named = attention.flatMap(({ item }) =>
    item.code === 'decision-required' ? (item.notes ?? []) : [],
  );
  const known = new Set([...has, ...named.map(({ noteId }) => noteId)]);
  const unnamed = left.filter(({ noteId }) => !known.has(noteId));
  const stateOf = ({ noteId }: DecidedRequest) => entryOf(noteId)?.state;
  const again = unnamed.flatMap((request) =>
    stateOf(request)?.decision?.phase === 'awaiting-owner'
      ? [{ noteId: request.noteId, title: request.title }]
      : [],
  );
  // Its note is not read again yet either: the last row stays, without what no longer applies.
  const unread = unnamed.filter((request) => {
    const state = stateOf(request);

    return state === undefined || state.decision?.phase === 'awaiting-execution';
  });
  const awaiting = [...named.filter(({ noteId }) => !has.has(noteId)), ...again];
  const gone = new Set([...has, ...left.map(({ noteId }) => noteId)]);
  const asking = new Set(
    requests.flatMap(({ carrier }) =>
      carrier.kind === 'session' && carrier.state === 'asks' ? [carrier.sessionId] : [],
    ),
  );

  const awaitingEntry = (entry?: AttentionEntry): AttentionEntry[] => {
    const [first, ...others] = awaiting;
    if (!first) {
      return [];
    }

    const asked = entryOf(first.noteId)?.state.decision?.escalation;

    return [
      {
        ...decisionRequiredEntry(entry?.item ?? DECISION_REQUIRED, [first, ...others], {
          noteHref,
          openNotes: onOpenNote,
        }),
        renderKey: entry?.renderKey ?? DECISION_REQUIRED.id,
        ...(asked?.givenBack
          ? {
              line: [
                t('agentNotes.decision.carrier.row.givenBack', {
                  reason: briefReason(asked.reason),
                }),
                ...(others.length > 0
                  ? [t('agentNotes.decision.carrier.row.more', { count: others.length })]
                  : []),
              ].join(' · '),
            }
          : {}),
      },
    ];
  };

  return {
    rows: [...requests, ...unread].map((request) => {
      const { noteId, title, carrier } = request;
      const failure = carryOut.failureOf(noteId);

      return {
        key: `decision:${noteId}`,
        group: groupOf(request, held, decideHeldOf(noteId)),
        title,
        carrier,
        text: carrierRowText(t, { carrier, held }),
        commands: has.has(noteId) ? commandsOf(request) : [],
        ...(noteHref && onOpenNote
          ? { open: { href: noteHref(noteId), onOpen: () => onOpenNote(noteId) } }
          : {}),
        ...(failure ? { notice: <StartFailure error={failure} specId={specId} /> } : {}),
      };
    }),
    attention: [
      ...attention.flatMap((entry) => {
        const { code, targetId, notes: about = [] } = entry.item;
        if (code === 'decision-required') {
          return awaitingEntry(entry);
        }

        // Its question is in the row of the decision.
        if (code === 'session-input' && targetId && asking.has(targetId)) {
          return [];
        }

        return code === 'decision-unexecuted' && about.every(({ noteId }) => gone.has(noteId))
          ? []
          : [entry];
      }),
      ...(waiting ? [] : awaitingEntry()),
    ],
    shown: [...requests, ...unread].map(({ noteId }) => noteId),
    dialog: carryOut.dialog,
  };
}
