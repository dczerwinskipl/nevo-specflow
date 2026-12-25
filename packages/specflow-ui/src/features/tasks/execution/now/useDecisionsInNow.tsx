import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { DecisionFacts } from '@nevo/specflow-contracts/workflow';
import {
  ChangeFailure,
  briefReason,
  carrierRowText,
  startsAskingAgent,
  useAgentNotes,
  useCarryOutDecision,
} from '../../../notes';
import { useOpenSession } from '../agent/useOpenSession';
import type { AttentionEntry } from './AttentionWorkRow';
import type { DecisionInNow } from './DecisionRow';
import type { RowCommand } from './TaskWorkRow';

type DecidedRequest = DecisionFacts['requests'][number];

const groupOf = ({ carrier }: DecidedRequest): DecisionInNow['group'] =>
  carrier.kind === 'owner' || (carrier.kind === 'session' && carrier.state === 'asks')
    ? 'needs-you'
    : carrier.kind === 'session'
      ? 'in-progress'
      : 'next';

/**
 * The Specification's decision requests in Now. A decided one has its own row, where the one who
 * carries it out puts it: an agent that works on it, automation or a step that will, or the owner who
 * starts an agent. One an agent gave back says why in its row in Needs you.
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
  readonly onOpenNote?: ((noteId: string) => void) | undefined;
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
  const carryOut = useCarryOutDecision(specId);
  const waiting = attention.some(({ item }) => item.code === 'decision-required');
  const forOwner = requests.some(({ carrier }) => carrier.kind === 'owner');
  const notes = useAgentNotes(specId, waiting || forOwner);
  const entryOf = (noteId: string) => notes.entries.find((entry) => entry.note.id === noteId);

  const commandsOf = (request: DecidedRequest): readonly RowCommand[] => {
    const { noteId, title, decisionId, carrier } = request;
    const change: RowCommand[] = onOpenNote
      ? [
          {
            id: 'change',
            label: t('agentNotes.decision.changeDecision'),
            onPress: () => onOpenNote(noteId),
            act: false,
            inMenu: true,
            ...(held
              ? { disabled: true, hint: t('agentNotes.decision.carrier.whenFinished') }
              : {}),
          },
        ]
      : [];
    if (carrier.kind === 'session') {
      return openSession
        ? [
            {
              id: 'session',
              label: t('workflowExecution.nowGrammar.openSession'),
              onPress: () => openSession(carrier.sessionId),
              act: false,
            },
          ]
        : [];
    }

    if (carrier.kind !== 'owner') {
      return change;
    }

    const starting = carryOut.startingNoteId === noteId;
    const entry = entryOf(noteId);
    const agentKnown = entry
      ? startsAskingAgent(entry)
      : notes.isPending && carrier.reason !== 'no-agent';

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
        disabled: held || starting || (entry === undefined && notes.isPending),
        busy: starting,
      },
      ...change,
    ];
  };

  const shown = requests.map(({ noteId }) => noteId);
  const has = new Set(shown);

  return {
    rows: requests.map((request) => {
      const { noteId, title, carrier } = request;
      const failure = carryOut.failureOf(noteId);

      return {
        key: `decision:${noteId}`,
        group: groupOf(request),
        title,
        carrier,
        text: carrierRowText(t, { carrier, held }),
        commands: commandsOf(request),
        ...(noteHref && onOpenNote
          ? { open: { href: noteHref(noteId), onOpen: () => onOpenNote(noteId) } }
          : {}),
        ...(failure ? { notice: <ChangeFailure error={failure} /> } : {}),
      };
    }),
    attention: attention.flatMap((entry) => {
      const { code, notes: named = [] } = entry.item;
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
