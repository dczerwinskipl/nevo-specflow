import type { AgentNoteEntry, AgentNoteEvent } from '@nevo/specflow-contracts/documents';
import { describe, expect, it } from 'vitest';

import { foldAgentNote, type AgentNoteTasks } from '../state/note-fold';
import { agentNote, agentNoteEvent } from '../state/store-contract.test-support';
import { noteAttention, withAttention } from './attention';

const NOTE = '0b9a8c7d-6e5f-4a3b-9c2d-1e0f9a8b7c6d';
const live = { status: 'ready', title: 'API', finished: false } as const;
const cancelled = { ...live, status: 'cancelled' } as const;
const ended = { ...live, finished: true } as const;

function entry(
  changes: readonly AgentNoteEvent['change'][],
  tasks: AgentNoteTasks = new Map([['api', live]]),
  fork = false,
): AgentNoteEntry {
  const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

  return foldAgentNote(
    agentNote(NOTE, '2026-12-10T08:00:00.000Z'),
    changes.map((change, index) =>
      agentNoteEvent(
        id(index),
        NOTE,
        `2026-12-10T09:0${String(index)}:00.000Z`,
        change,
        fork || index === 0 ? null : id(index - 1),
      ),
    ),
    tasks,
  );
}

const plan: AgentNoteEvent['change'] = { kind: 'plan', taskIds: ['api'], taskTitles: ['API'] };
const later = { kind: 'postpone', until: 'later' } as const;
const reject = { kind: 'reject', reason: 'No.' } as const;
const created = {
  kind: 'resolve',
  resolution: 'task-created',
  reason: 'Covered.',
  taskId: 'api',
} as const;
const escalate = { kind: 'escalate', reason: 'Which way?' } as const;
const decide = {
  kind: 'decide',
  instruction: 'This way.',
  route: { kind: 'in-place' },
} as const;
const tasksOf = (task: typeof live | typeof cancelled | typeof ended): AgentNoteTasks =>
  new Map([['api', task]]);

describe('noteAttention', () => {
  const running = { ended: false, holdsCompletion: false };

  it.each<[string, AgentNoteEntry, string | undefined]>([
    ['nobody looked at it', entry([]), 'new'],
    ['reopened', entry([reject, { kind: 'reopen', reason: 'Yes.' }]), 'reopened'],
    ['changed in two places', entry([reject, created], undefined, true), 'conflict'],
    ['its Task was cancelled', entry([created], tasksOf(cancelled)), 'task-cancelled'],
    ['its Task was removed', entry([created], new Map()), 'task-removed'],
    ['a planned Task ended without it', entry([plan], tasksOf(ended)), 'task-finished'],
    ['postponed and due', entry([later], tasksOf(ended)), 'postponed-due'],
    ['postponed', entry([later]), undefined],
    ['planned', entry([plan]), undefined],
    ['resolved into a live Task', entry([created]), undefined],
    ['rejected', entry([reject]), undefined],
    ['waits for the owner', entry([escalate]), 'decision-requested'],
    ['decided, a step carries it out', entry([escalate, decide]), undefined],
  ])('%s', (_name, given, reason) => {
    expect(noteAttention(given, running)?.reason).toBe(reason);
    expect(noteAttention(given, { ...running, ended: true })).toBeUndefined();
  });

  it('counts a postponed note as due while it holds the completion', () => {
    const holding = { ...running, holdsCompletion: true };

    expect(noteAttention(entry([later]), holding)).toEqual({
      kind: 'review',
      reason: 'postponed-due',
    });
    expect(noteAttention(entry([plan]), holding)).toBeUndefined();
  });

  it('needs the owner for a decision nobody carries out by itself', () => {
    const attention = (context: Partial<Parameters<typeof withAttention>[1]>) =>
      withAttention(entry([escalate, decide]), { ...running, ...context }).state;
    const automation = (state: 'off') => ({
      executor: { kind: 'none' as const },
      automation: { state, tries: new Map() },
    });

    expect(attention(automation('off'))).toMatchObject({
      decision: { carrier: { kind: 'owner', reason: 'automation-off' } },
      attention: { kind: 'decide', reason: 'decision-not-carried-out' },
    });
    expect(
      attention({ executor: { kind: 'step', step: 'review', title: 'Review' } }),
    ).toMatchObject({ decision: { carrier: { kind: 'step', step: 'review' } } });
  });

  it.each(['awaiting-confirmation', 'person-working'] as const)(
    'needs nothing for a decision while the step the run is at does (%s)',
    (reason) => {
      const { state } = withAttention(entry([escalate, decide]), {
        ...running,
        executor: { kind: 'none', held: { reason, step: 'review', title: 'Review' } },
      });
      expect(state.decision?.carrier).toMatchObject({ kind: 'owner', reason });
      expect(state.attention).toBeUndefined();
    },
  );

  it('needs the owner while the agent of the decision asks, not while it works', () => {
    const decided = entry([escalate, decide]);
    const reasonOf = (state: 'asks' | 'working') =>
      withAttention(decided, {
        ...running,
        executor: { kind: 'none' },
        automation: {
          state: 'on',
          tries: new Map([
            [
              decided.state.decision!.current!.eventId,
              {
                state,
                startedBy: 'automation',
                sessionId: 'session-1',
                provider: 'codex',
                startedAt: '2026-12-25T10:00:00.000Z',
              },
            ],
          ]),
        },
      }).state.attention;

    expect(reasonOf('asks')).toEqual({ kind: 'decide', reason: 'decision-agent-asks' });
    expect(reasonOf('working')).toBeUndefined();
  });
});
