import { describe, expect, it } from 'vitest';
import type { RecentResult, TaskListResponse } from '@nevo/specflow-contracts/specs/workspace';
import {
  activeWorkGroup,
  holdingUnknownWork,
  nextWorkOf,
  primaryKeyOf,
  taskListDigestOf,
  type PrimaryCandidate,
} from './nowModel';

type Position = TaskListResponse['groups'][number]['tasks'][number] extends infer Row
  ? Row extends { facts: { position: infer P } }
    ? P
    : never
  : never;

const row = (
  id: string,
  position: Position,
  options: { startable?: boolean; definitionChanged?: boolean } = {},
) => ({
  id,
  title: `Task ${id}`,
  type: { id: 'backend', title: 'Backend' },
  dependsOn: [],
  status: { id: 'ready', label: 'Ready', lifecycle: 'ready' },
  facts: {
    preparation: 'ready',
    escalated: false,
    position,
    startable: options.startable ?? true,
    startBlockers: [],
    definitionChanged: options.definitionChanged ?? false,
  },
  blocksSpecification: false,
});

const list = (...groups: (readonly ReturnType<typeof row>[])[]): TaskListResponse =>
  ({
    specId: 'spec-1',
    groups: groups.map((tasks, index) => ({
      id: `g${index}`,
      name: `Group ${index}`,
      summary: 'row',
      collapsed: false,
      tasks,
    })),
    progress: { completed: 0, total: 0 },
    attention: [],
  }) as unknown as TaskListResponse;

const result = (taskId: string, overrides: Partial<RecentResult> = {}): RecentResult => ({
  subject: { kind: 'task', taskId, taskTitle: `Task ${taskId}` },
  step: { id: 'implement', title: 'Implement' },
  attempt: 1,
  sequence: 1,
  at: '2026-12-01T10:00:00.000Z',
  transition: { id: 'done', result: 'pass' },
  target: { kind: 'step', step: { id: 'review', title: 'Review' } },
  actor: { actorId: 'owner' },
  hasFeedback: false,
  ...overrides,
});

describe('activeWorkGroup', () => {
  it('puts an attempt that needs the owner in Needs you, any other in In progress', () => {
    expect(activeWorkGroup({ needsOwner: true })).toBe('needs-you');
    expect(activeWorkGroup({ needsOwner: false })).toBe('in-progress');
  });
});

describe('nextWorkOf', () => {
  const ready = (step: string) => ({ state: 'ready', step }) as const;
  const fresh = { state: 'not-started' } as const;

  it('lists continuations first, then fresh starts, each in list order, at most three', () => {
    const next = nextWorkOf(
      list(
        [row('a', fresh), row('b', ready('review'))],
        [row('c', fresh), row('d', ready('implement')), row('e', fresh)],
      ),
      [],
    );

    expect(next.rows.map((entry) => entry.taskId)).toEqual(['b', 'd', 'a']);
    expect(next.count).toBe(5);
  });

  it('keeps Tasks left to the owner apart, also beyond the three, and leaves out those shown elsewhere', () => {
    const next = nextWorkOf(
      list([
        row('a', fresh),
        row('b', fresh),
        row('c', fresh),
        row('d', ready('x')),
        row('e', fresh),
      ]),
      [],
      undefined,
      { shownElsewhere: new Set(['a']), needsOwner: new Set(['d', 'e']) },
    );

    expect(next.rows.map((entry) => entry.taskId)).toEqual(['b', 'c']);
    expect(next.needsOwner?.map((entry) => entry.taskId)).toEqual(['d', 'e']);
    expect(next).toMatchObject({ count: 2, continuations: 0 });
  });

  it('leaves out Tasks that cannot start, changed definitions and started work', () => {
    const next = nextWorkOf(
      list([
        row('a', fresh, { startable: false }),
        row('b', ready('review'), { definitionChanged: true }),
        row('c', { state: 'active', step: 'implement', attempt: 1 }),
        row('d', fresh),
      ]),
      [],
    );

    expect(next).toEqual({
      rows: [
        {
          taskId: 'd',
          title: 'Task d',
          typeTitle: 'Backend',
          label: { kind: 'fresh' },
          humanOnly: false,
        },
      ],
      count: 1,
      continuations: 0,
    });
  });

  it('names a continuation by its newest result: its step, changes requested, or neither', () => {
    const next = nextWorkOf(
      list([
        row('a', ready('review')),
        { ...row('b', ready('implement')), changesRequested: true } as never,
        row('c', ready('x')),
      ]),
      [
        result('a'),
        result('b', {
          step: { id: 'review', title: 'Review' },
          transition: { id: 'changes', result: 'rework', verdict: 'returns' },
          target: { kind: 'step', step: { id: 'implement', title: 'Implement' } },
          hasFeedback: true,
        }),
        result('a', { target: { kind: 'step', step: { id: 'old', title: 'Old' } } }),
      ],
    );

    expect(next.rows.map((entry) => entry.label.kind)).toEqual([
      'continuation',
      'changes-requested',
      'next-step',
    ]);
    expect(next.rows[0]?.label).toEqual({ kind: 'continuation', step: 'Review' });
  });

  // T3 review m1: an owner's return after the result moved the Task to another step.
  it('reads "Ready for the next step" when the newest result handed it to another step', () => {
    const next = nextWorkOf(list([row('a', ready('implement'))]), [result('a')]);

    expect(next.rows[0]?.label).toEqual({ kind: 'next-step' });
  });

  // T3 review M5: a step without an agent executor is a person's; Next offers no agent for it.
  it('marks a Task whose next step only a person may do', () => {
    const human = {
      ...row('a', fresh),
      facts: {
        ...row('a', fresh).facts,
        attention: {
          subject: { kind: 'task', specId: 'spec-1', taskId: 'a' },
          actor: 'owner',
          reason: 'human-step',
          step: 'design',
        },
      },
    };

    expect(
      nextWorkOf(list([human, row('b', fresh)]), []).rows.map((entry) => entry.humanOnly),
    ).toEqual([true, false]);
  });

  it('reads a rejection as changes requested', () => {
    const rejected = result('a', {
      confirmation: { state: 'rejected', at: '2026-12-01T11:00:00.000Z', actor: { actorId: 'o' } },
    });

    expect(
      nextWorkOf(list([{ ...row('a', ready('implement')), changesRequested: true } as never]), [
        rejected,
      ]).rows[0]?.label,
    ).toEqual({
      kind: 'changes-requested',
      result: rejected,
    });
  });

  it('reads changesRequested from the Runtime TaskListRow even when recentResults is empty', () => {
    const fromRuntime = { ...row('a', ready('implement')), changesRequested: true };

    expect(nextWorkOf(list([fromRuntime]), []).rows[0]?.label).toEqual({
      kind: 'changes-requested',
    });
  });
});

describe('primaryKeyOf', () => {
  const candidates: PrimaryCandidate[] = [
    { key: 'next:a', group: 'next', available: true },
    { key: 'progress:b', group: 'in-progress', available: true },
    { key: 'needs:c', group: 'needs-you', available: false },
    { key: 'needs:d', group: 'needs-you', available: true },
    { key: 'blocker', group: 'blocker', available: true },
  ];
  const page = { stale: false, outcomeUnknown: false };

  it('takes the first Needs you row with an available command, passing on one without', () => {
    expect(primaryKeyOf(candidates, page)).toBe('needs:d');
  });

  it('then the checkout blocker, then In progress, then Next', () => {
    const rest = candidates.filter((candidate) => candidate.group !== 'needs-you');
    expect(primaryKeyOf(rest, page)).toBe('blocker');
    expect(primaryKeyOf(rest.slice(0, 2), page)).toBe('progress:b');
    expect(primaryKeyOf(rest.slice(0, 1), page)).toBe('next:a');
  });

  it('has none while the page is stale', () => {
    expect(primaryKeyOf(candidates, { ...page, stale: true })).toBeUndefined();
  });

  it('takes only the first available check while an outcome is unknown', () => {
    const unknown = { ...page, outcomeUnknown: true };
    const check = (key: string, available = true): PrimaryCandidate => ({
      key,
      group: 'needs-you',
      available,
      whileUnknown: true,
    });

    expect(primaryKeyOf(candidates, unknown)).toBeUndefined();
    expect(primaryKeyOf([...candidates, check('a', false), check('b'), check('c')], unknown)).toBe(
      'b',
    );
    expect(primaryKeyOf([check('b')], { ...unknown, stale: true })).toBeUndefined();
  });
});

describe('taskListDigestOf', () => {
  const groups = [{ id: 'ready', tasks: [{ id: 'a', status: 'Ready' }] }];

  it('changes with a group, a status, an attention mark or an attempt state', () => {
    const base = taskListDigestOf({ groups, activeWorks: [] });

    expect(taskListDigestOf({ groups, activeWorks: [] })).toBe(base);
    expect(
      taskListDigestOf({
        groups: [{ id: 'in-progress', tasks: groups[0]!.tasks }],
        activeWorks: [],
      }),
    ).not.toBe(base);
    expect(
      taskListDigestOf({
        groups: [{ id: 'ready', tasks: [{ id: 'a', status: 'Ready', attention: true }] }],
        activeWorks: [],
      }),
    ).not.toBe(base);
    expect(taskListDigestOf({ groups, activeWorks: [{ taskId: 'a', state: 'working' }] })).not.toBe(
      base,
    );
  });
});

it('takes no attempt without a record for one that holds the agent starts', () => {
  const unrecorded = { state: 'outcome-unknown', unrecorded: true } as const;
  const unknown = { state: 'outcome-unknown' } as const;

  expect(holdingUnknownWork([{ state: 'working' }, unrecorded])).toBeUndefined();
  expect(holdingUnknownWork([unrecorded, unknown])).toBe(unknown);
});
