// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import type { DecisionCarrier } from '@nevo/specflow-contracts/documents';
import { LocalizationProvider, createSpecFlowI18n } from '../../../../i18n';
import {
  decidedDecisionNote,
  givenBackDecisionNote,
  ownerDecisionNote,
  agentNoteListOf,
} from '../../../notes/page/noteEntries.stories-support';
import type { AttentionEntry } from './AttentionWorkRow';
import { useDecisionsInNow } from './useDecisionsInNow';

const list = vi.hoisted(() => vi.fn());
vi.mock('../../../../app/useAppServices', () => ({
  useAppServices: () => ({ agentNotesApi: { list } }),
}));
vi.mock('../agent/useOpenSession', () => ({ useOpenSession: () => vi.fn() }));
vi.mock('../decisions/RunDecisionDialog', () => ({ RunDecisionDialog: () => null }));

afterEach(cleanup);

const { id, title } = decidedDecisionNote.note;
const attentionOf = (code: string): AttentionEntry =>
  ({
    item: { id: code, kind: 'specification', title, code, notes: [{ noteId: id, title }] },
    icon: 'circle-alert',
    renderKey: code,
  }) as unknown as AttentionEntry;

function inNow(
  carrier: DecisionCarrier | undefined,
  {
    attention = [],
    held = false,
    onOpenNote = vi.fn(),
  }: { attention?: AttentionEntry[]; held?: boolean; onOpenNote?: () => void } = {},
) {
  const requests = carrier ? [{ noteId: id, title, decisionId: 'decision-1', carrier }] : [];

  return renderHook(
    () =>
      useDecisionsInNow({
        specId: 'spec-1',
        requests,
        attention,
        readAt: 1,
        held,
        noteHref: (noteId) => `/notes/${noteId}`,
        onOpenNote,
      }),
    {
      wrapper: ({ children }: { children: ReactNode }) => (
        <LocalizationProvider instance={createSpecFlowI18n('en')}>
          <QueryClientProvider client={new QueryClient()}>{children}</QueryClientProvider>
        </LocalizationProvider>
      ),
    },
  ).result;
}

const session = (state: 'working' | 'asks'): DecisionCarrier => ({
  kind: 'session',
  state,
  startedBy: 'automation',
  sessionId: 'session-1',
  provider: 'codex',
  startedAt: '2026-12-25T10:00:00.000Z',
});

it.each([
  [{ kind: 'automation' }, 'next', ['change']],
  [{ kind: 'step', step: 'design', title: 'Design' }, 'next', ['change']],
  [session('working'), 'in-progress', ['session']],
  [session('asks'), 'needs-you', ['session']],
  [{ kind: 'owner', reason: 'automation-off' }, 'needs-you', ['run', 'change']],
  [
    { kind: 'owner', reason: 'not-carried-out', sessionId: 'session-1' },
    'needs-you',
    ['run', 'change', 'session'],
  ],
  [
    { kind: 'owner', reason: 'awaiting-confirmation', step: 'design', title: 'Design' },
    'next',
    ['change'],
  ],
  [
    { kind: 'owner', reason: 'person-working', step: 'design', title: 'Design' },
    'next',
    ['change'],
  ],
  [{ kind: 'owner', reason: 'no-step' }, 'needs-you', ['change', 'resolve']],
] satisfies [DecisionCarrier, string, string[]][])(
  'puts a decision where the one who carries it out puts it: %o',
  (carrier, group, commands) => {
    list.mockResolvedValue(agentNoteListOf([decidedDecisionNote]));
    const [row] = inNow(carrier).current.rows;

    expect(row?.group).toBe(group);
    expect(row?.commands.map((command) => command.id)).toEqual(commands);
  },
);

it('opens the note with the dialog the action names', () => {
  list.mockResolvedValue(agentNoteListOf([decidedDecisionNote]));
  const onOpenNote = vi.fn();
  const [row] = inNow({ kind: 'owner', reason: 'no-step' }, { onOpenNote }).current.rows;
  row?.commands.forEach((command) => command.onPress());

  expect(onOpenNote.mock.calls).toEqual([
    [id, 'decide'],
    [id, 'resolve'],
  ]);
});

it('waits in Next, without a start, while another agent works', () => {
  list.mockResolvedValue(agentNoteListOf([decidedDecisionNote]));
  const [row] = inNow({ kind: 'owner', reason: 'automation-off' }, { held: true }).current.rows;

  expect(row?.text).toBe('Decided · you can run an agent when the current one finishes');
  expect(row?.group).toBe('next');
  expect(row?.commands).toMatchObject([
    { id: 'change', disabled: true, hint: 'When the agent finishes' },
  ]);
});

it('needs the owner for a decision they can change while an agent works', async () => {
  const { state } = decidedDecisionNote;
  const note = (whileAgentWorks: boolean) => ({
    ...decidedDecisionNote,
    state: {
      ...state,
      decision: {
        ...state.decision,
        ...(whileAgentWorks ? { whileAgentWorks: true as const } : {}),
      },
    },
  });
  list.mockResolvedValue(agentNoteListOf([note(true)]));
  const allowed = inNow({ kind: 'owner', reason: 'no-step' }, { held: true });
  await waitFor(() => expect(allowed.current.rows[0]?.group).toBe('needs-you'));
  expect(allowed.current.rows[0]?.commands[0]).toMatchObject({ id: 'change' });
  expect(allowed.current.rows[0]?.commands[0]).not.toHaveProperty('disabled');

  list.mockResolvedValue(agentNoteListOf([note(false)]));
  const held = inNow({ kind: 'owner', reason: 'no-step' }, { held: true });
  await waitFor(() => expect(list).toHaveBeenCalled());
  expect(held.current.rows[0]?.group).toBe('next');
});

it('has three dots only where the agent choice opens first', async () => {
  list.mockResolvedValue(agentNoteListOf([decidedDecisionNote]));
  const labelOf = (reason: 'automation-off' | 'no-agent') =>
    inNow({ kind: 'owner', reason }).current.rows[0]?.commands[0]?.label;

  expect(labelOf('automation-off')).toBe('Run with agent');
  expect(labelOf('no-agent')).toBe('Run with agent…');
  // The owner's own request: no agent asked, which its note says.
  list.mockResolvedValue(
    agentNoteListOf([
      {
        ...ownerDecisionNote,
        note: { ...ownerDecisionNote.note, id: decidedDecisionNote.note.id },
      },
    ]),
  );
  const own = inNow({ kind: 'owner', reason: 'automation-off' });
  await waitFor(() => expect(own.current.rows[0]?.commands[0]?.label).toBe('Run with agent…'));
});

it('gives a decided request one row, and leaves an item it has no row for', () => {
  list.mockResolvedValue(agentNoteListOf([decidedDecisionNote]));
  const attention = [attentionOf('decision-unexecuted')];

  expect(
    inNow({ kind: 'owner', reason: 'automation-off' }, { attention }).current.attention,
  ).toEqual([]);
  expect(inNow(undefined, { attention }).current.attention).toHaveLength(1);
});

it('leaves the question of its agent to the row of the decision', () => {
  list.mockResolvedValue(agentNoteListOf([decidedDecisionNote]));
  const asks = (targetId: string) => {
    const entry = attentionOf('session-input');

    return { ...entry, item: { ...entry.item, kind: 'session' as const, targetId } };
  };

  const attention = [asks('session-1'), asks('session-2')];

  expect(inNow(session('asks'), { attention }).current.attention).toEqual([attention[1]]);
  expect(inNow(session('working'), { attention }).current.attention).toHaveLength(2);
});

it('says shortly why an agent gave the decision back', async () => {
  list.mockResolvedValue(agentNoteListOf([givenBackDecisionNote]));
  const result = inNow(undefined, { attention: [attentionOf('decision-required')] });

  await waitFor(() =>
    expect(result.current.attention[0]?.line).toMatch(
      /^An agent gave the decision back · An allowlist of issuers does not help/,
    ),
  );
  expect(result.current.attention[0]!.line!.length).toBeLessThan(170);
});

type Requests = Parameters<typeof useDecisionsInNow>[0]['requests'];
interface Reads {
  readonly requests?: Requests;
  readonly attention?: readonly AttentionEntry[];
  readonly readAt?: number;
}
const NONE: Requests = [];
const decided: Requests = [
  { noteId: id, title, decisionId: 'decision-1', carrier: { kind: 'automation' } },
];
const required = (...notes: { noteId: string; title: string }[]): AttentionEntry => {
  const entry = attentionOf('decision-required');

  return { ...entry, item: { ...entry.item, title: notes[0]!.title, notes } };
};

/** Now while its reads land one after the other. */
function reading(first: Reads) {
  const client = new QueryClient();
  const { result, rerender } = renderHook(
    ({ requests = NONE, attention = [], readAt = 1 }: Reads) =>
      useDecisionsInNow({ specId: 'spec-1', requests, attention, readAt, held: false }),
    {
      initialProps: first,
      wrapper: ({ children }: { children: ReactNode }) => (
        <LocalizationProvider instance={createSpecFlowI18n('en')}>
          <QueryClientProvider client={client}>{children}</QueryClientProvider>
        </LocalizationProvider>
      ),
    },
  );

  return {
    rerender,
    now: () => result.current,
    rows: () => [
      ...result.current.rows.map((row) => `decided ${row.title}`),
      ...result.current.attention.map(({ item }) => `${item.code} ${item.title}`),
    ],
  };
}

it('has one row for a request that is decided while the attention still asks for it', () => {
  list.mockResolvedValue(agentNoteListOf([decidedDecisionNote]));
  const other = { noteId: 'other', title: 'Another question' };
  const { rows, rerender, now } = reading({ attention: [required({ noteId: id, title }, other)] });
  expect(rows()).toEqual([`decision-required ${title}`]);

  rerender({ requests: decided, attention: [required({ noteId: id, title }, other)] });
  expect(rows()).toEqual([`decided ${title}`, 'decision-required Another question']);
  expect(now().attention[0]?.item.notes).toEqual([other]);
  expect(now().attention[0]?.reason).toMatchObject({
    key: 'taskOverview.attention.reason.decisionRequired',
  });

  rerender({ requests: decided, attention: [required({ noteId: id, title })] });
  expect(rows()).toEqual([`decided ${title}`]);
});

it('keeps a row for a request given back until the attention asks for it', async () => {
  let answer: (notes: ReturnType<typeof agentNoteListOf>) => void = () => undefined;
  list.mockReturnValue(new Promise((resolve) => (answer = resolve)));
  const { rows, rerender, now } = reading({ requests: decided });

  rerender({});
  expect(rows()).toEqual([`decided ${title}`]);
  expect(now().rows[0]?.commands).toEqual([]);

  answer(agentNoteListOf([givenBackDecisionNote]));
  await waitFor(() => expect(rows()).toEqual([`decision-required ${title}`]));
  expect(now().attention[0]?.line).toMatch(/^An agent gave the decision back/);

  rerender({ readAt: 2, attention: [required({ noteId: id, title })] });
  expect(rows()).toEqual([`decision-required ${title}`]);
});

it('keeps no row for a request that is closed', async () => {
  const { decision: _asked, ...state } = decidedDecisionNote.state;
  list.mockResolvedValue(
    agentNoteListOf([
      { ...decidedDecisionNote, state: { ...state, status: 'done', decision: {} } },
    ]),
  );
  const { rows, rerender } = reading({ requests: decided });

  rerender({ attention: [attentionOf('decision-unexecuted')] });
  await waitFor(() => expect(rows()).toEqual([]));
});
