import {
  startableNextStep,
  type AttentionItem,
  type BrokenTaskFacts,
  type ExecutionCatalogue,
  type ExecutionInspection,
  type ExecutionReading,
  type TaskFacts,
} from '@nevo/specflow-engine';
import { describe, expect, it } from 'vitest';

import { taskListOf } from '../list/read-task-list';
import { workspaceTasksOf } from '../workspace/engine-contribution';
import { DEFAULT_DASHBOARD_GROUPING, parseDashboardGrouping } from './default-grouping';

const SPEC = 'spec';
const catalogue = {
  taskType: (id: string) => (id === 'implementation' ? { id, title: 'Implementation' } : undefined),
} as unknown as ExecutionCatalogue;

const facts = (over: Partial<TaskFacts> = {}): TaskFacts => ({
  preparation: 'ready',
  escalated: false,
  position: { state: 'not-started' },
  startable: true,
  startBlockers: [],
  definitionChanged: false,
  ...over,
});
const blocked = (startBlockers: TaskFacts['startBlockers'], over: Partial<TaskFacts> = {}) =>
  facts({ startable: false, startBlockers, ...over });
const contextItem: AttentionItem = {
  subject: { kind: 'task', specId: SPEC, taskId: 't-07' },
  step: 'implement',
  reason: 'context-unresolved',
  actor: 'owner',
  action: 'edit-context',
  message: '1 required context entry does not resolve: edit the context before the task can start.',
};
const stuckItem: AttentionItem = {
  subject: { kind: 'specification', specId: SPEC },
  step: 'implementation',
  stepTitle: 'Implementation',
  reason: 'tasks-stuck',
  actor: 'owner',
  action: 'review-tasks',
  message:
    'The specification cannot continue until 2 tasks move: t-04 is a draft, t-05 is on hold.',
  taskIds: ['t-04', 't-05'],
  blocking: [
    { taskId: 't-04', cause: 'draft' },
    { taskId: 't-05', cause: 'on-hold' },
  ],
};

/** The control-center scenario: one Task per default group, a context blocker and a stuck wait. */
function scenario(
  overrides: Record<string, TaskFacts> = {},
  attention: AttentionItem[] = [stuckItem, contextItem],
  broken: BrokenTaskFacts[] = [],
) {
  const all: Record<string, TaskFacts> = {
    't-04': blocked([{ kind: 'status', status: 'draft' }], { preparation: 'draft' }),
    build: facts({
      position: { state: 'active', step: 'implement', attempt: 1 },
      startable: false,
    }),
    'ready-1': facts(),
    't-07': blocked(
      [{ kind: 'context-unresolved', entries: [{ index: 0, kind: 'path', reason: 'not-found' }] }],
      { attention: contextItem },
    ),
    'waiting-1': blocked([{ kind: 'dependencies', waitingFor: ['build'], unsatisfiable: [] }], {
      dependencyWait: { waitingFor: ['build'], unsatisfiable: [] },
    }),
    'awaited-1': blocked([{ kind: 'context-awaited', entries: [{ index: 0, kind: 'path' }] }]),
    't-05': blocked([{ kind: 'status', status: 'on-hold' }], { preparation: 'on-hold' }),
    'done-1': facts({ position: { state: 'terminal', outcome: 'completed' }, startable: false }),
    'gone-1': blocked([{ kind: 'status', status: 'cancelled' }], { preparation: 'cancelled' }),
    ...overrides,
  };

  return basisOf(all, attention, broken);
}

function basisOf(
  all: Record<string, TaskFacts>,
  attention: AttentionItem[] = [],
  broken: BrokenTaskFacts[] = [],
) {
  const inspection = {
    specId: SPEC,
    tasks: Object.keys(all).map((taskId) => ({
      record: { taskId, title: `Title ${taskId}`, type: 'implementation', dependsOn: [] },
    })),
    brokenTasks: broken.map((task) => task.taskId),
    attention,
  } as unknown as ExecutionInspection;
  const reading = {
    inspection,
    facts: new Map(Object.entries(all)),
    broken,
    progress: { completed: 1, total: 8, cancelled: 1, ended: 0, onHold: 1 },
    preparation: 'preparing',
  } as unknown as ExecutionReading;

  return { reading, catalogue };
}

const groupIds = (groups: readonly { id: string; tasks: readonly { id: string }[] }[]) =>
  Object.fromEntries(groups.map((group) => [group.id, group.tasks.map((task) => task.id)]));

describe('the default dashboard grouping', () => {
  it('maps the neutral facts to one group each: Cannot start is not Ready to start', () => {
    const list = taskListOf(scenario(), {});

    expect(groupIds(list.groups)).toEqual({
      'needs-approval': ['t-04'],
      'in-progress': ['build'],
      ready: ['ready-1'],
      'cannot-start': ['t-07'],
      // Normal dependency waiting and an awaited process artifact are waits, not blockers.
      waiting: ['awaited-1', 'waiting-1'],
      'on-hold': ['t-05'],
      done: ['done-1'],
      cancelled: ['gone-1'],
    });
    // Done and Cancelled start collapsed (owner, 2026-12-23).
    expect(list.groups.filter((group) => group.collapsed).map((group) => group.id)).toEqual([
      'done',
      'cancelled',
    ]);
    const row = list.groups.flatMap((group) => group.tasks).find((task) => task.id === 't-07');
    expect(row).toMatchObject({
      status: { id: 'blocked', label: 'Cannot start', lifecycle: 'blocked' },
      facts: { attention: { reason: 'context-unresolved', action: 'edit-context' } },
    });
  });

  it('moves a Task with its facts: started, finished, held', () => {
    const started = taskListOf(
      scenario({
        'ready-1': facts({
          position: { state: 'active', step: 'implement', attempt: 1 },
          startable: false,
        }),
      }),
      {},
    );
    expect(groupIds(started.groups)['in-progress']).toEqual(['build', 'ready-1']);

    const finished = taskListOf(
      scenario({
        'ready-1': facts({
          position: { state: 'terminal', outcome: 'completed' },
          startable: false,
        }),
      }),
      {},
    );
    expect(groupIds(finished.groups).done).toEqual(['done-1', 'ready-1']);
    expect(groupIds(finished.groups)).not.toHaveProperty('ready');

    // The context was fixed: the blocker and its attention are gone, it is ready to start.
    const fixed = taskListOf(scenario({ 't-07': facts() }, [stuckItem]), {});
    expect(groupIds(fixed.groups).ready).toEqual(['ready-1', 't-07']);
    expect(fixed.attention.map((item) => item.reason)).toEqual(['tasks-stuck']);
  });

  it('is validated data: a repeated id or an unknown fact is refused', () => {
    const groups = DEFAULT_DASHBOARD_GROUPING.groups;
    expect(() =>
      parseDashboardGrouping({ ...DEFAULT_DASHBOARD_GROUPING, groups: [...groups, groups[0]] }),
    ).toThrow('repeats a group id');
    expect(() =>
      parseDashboardGrouping({
        ...DEFAULT_DASHBOARD_GROUPING,
        groups: [{ ...groups[0], when: { attention: true } }],
      }),
    ).toThrow('schema');
  });
});

describe('the Overview tasks section', () => {
  it("lists the owner's own attempt of an In progress Task as active work (#252)", () => {
    const { reading } = scenario();
    const tasks = reading.inspection.tasks.map((entry) =>
      entry.record.taskId === 'build'
        ? {
            ...entry,
            record: {
              ...entry.record,
              run: {
                workflow: { id: 'implementation', version: '1' },
                position: { state: 'active', step: 'implement', attempt: 1 },
                attempts: [
                  {
                    step: 'implement',
                    attempt: 1,
                    sequence: 1,
                    startedAt: '2026-12-01T10:00:00.000Z',
                    actor: { class: 'human', details: { actorId: 'local:ann', trust: 'local' } },
                  },
                ],
                returns: [],
              },
            },
          }
        : entry,
    );
    const section = workspaceTasksOf({
      reading: { ...reading, inspection: { ...reading.inspection, tasks } } as ExecutionReading,
      catalogue: {
        ...catalogue,
        workflow: () => ({ steps: [{ id: 'implement', title: 'Implement' }] }),
      } as unknown as ExecutionCatalogue,
    }).section;

    expect(section).toMatchObject({
      data: {
        activeWorks: [
          {
            taskId: 'build',
            state: 'owner-working',
            needsOwner: false,
            actor: { actorId: 'local:ann' },
          },
        ],
      },
    });
  });

  it('summarizes the groups, marks attention rows and explains why the specification is stuck', () => {
    const contribution = workspaceTasksOf(scenario());
    if (contribution.section.state !== 'available') {
      throw new Error('unavailable');
    }

    const { data } = contribution.section;
    const ids = (tasks: readonly { id: string }[]) => tasks.map((task) => task.id);
    expect(
      data.overview.rows.map((row) => [row.groupId, row.count, ids(row.tasks), row.more]),
    ).toEqual([
      ['needs-approval', 1, ['t-04'], 0],
      ['in-progress', 1, ['build'], 0],
      ['ready', 1, ['ready-1'], 0],
      ['cannot-start', 1, ['t-07'], 0],
      ['waiting', 2, ['awaited-1', 'waiting-1'], 0],
      ['on-hold', 1, ['t-05'], 0],
    ]);
    // Each preview Task is the Tasks page row itself (one projection), with its attention item.
    const page = taskListOf(scenario(), {}).groups.flatMap((group) => group.tasks);
    for (const task of data.overview.rows.flatMap((row) => row.tasks)) {
      expect(task).toEqual(page.find((row) => row.id === task.id));
    }

    expect(
      data.overview.rows.find((row) => row.groupId === 'cannot-start')?.tasks[0],
    ).toMatchObject({
      title: 'Title t-07',
      type: { id: 'implementation', title: 'Implementation' },
      status: { id: 'blocked', lifecycle: 'blocked' },
      attention: { reason: 'context-unresolved', action: 'edit-context' },
    });
    expect(data.overview.compact).toEqual([
      { groupId: 'done', name: 'Done', count: 1 },
      { groupId: 'cancelled', name: 'Cancelled', count: 1 },
    ]);
    expect(data.overview.stuck).toEqual([
      { taskId: 't-04', title: 'Title t-04', cause: 'draft' },
      { taskId: 't-05', title: 'Title t-05', cause: 'on-hold' },
    ]);
    expect(data).toMatchObject({ completed: 1, total: 8, cancelled: 1, ended: 0, onHold: 1 });
    expect(data.attention).toEqual([
      {
        id: 'specification-attention',
        kind: 'specification',
        title: 'Implementation',
        priority: 'normal',
        reason: stuckItem.message,
        code: 'tasks-stuck',
        // The item's step, so a client's action can name it.
        stepTitle: 'Implementation',
        actor: 'owner',
        action: 'review-tasks',
        taskIds: ['t-04', 't-05'],
        blocking: stuckItem.blocking,
      },
      expect.objectContaining({
        id: 'task-attention.t-07',
        kind: 'task',
        title: 'Title t-07',
        targetId: 't-07',
        code: 'context-unresolved',
        action: 'edit-context',
      }),
    ]);
    const rows = data.groups.flatMap((group) => group.tasks);
    expect(rows.filter((row) => row.attention).map((row) => row.id)).toEqual([
      't-04',
      't-07',
      't-05',
    ]);
  });

  it('carries the recorded hold reason of a Task on hold only', () => {
    const basis = scenario();
    const records = basis.reading.inspection.tasks.map((entry) => entry.record) as unknown as {
      taskId: string;
      status?: string;
      statusChange?: { source: string; reason?: string };
    }[];
    Object.assign(
      records.find((record) => record.taskId === 't-05')!,
      {
        status: 'on-hold',
        statusChange: { source: 'decision', at: '2026-11-16T10:00:00Z', reason: 'Waiting for IT.' },
      },
    );
    Object.assign(
      records.find((record) => record.taskId === 'gone-1')!,
      {
        status: 'cancelled',
        statusChange: { source: 'decision', at: '2026-11-16T10:00:00Z', reason: 'Not needed.' },
      },
    );
    const rows = taskListOf(basis, {}).groups.flatMap((group) => group.tasks);

    expect(rows.find((row) => row.id === 't-05')).toMatchObject({ holdReason: 'Waiting for IT.' });
    expect(rows.find((row) => row.id === 'gone-1')).not.toHaveProperty('holdReason');
  });
});

describe('the blocking filter', () => {
  it('keeps only the Tasks the current tasks-stuck names, in their normal groups', () => {
    const list = taskListOf(scenario(), { blocking: 'specification' });

    expect(groupIds(list.groups)).toEqual({ 'needs-approval': ['t-04'], 'on-hold': ['t-05'] });
    expect(list.filter).toEqual({ blocking: 'specification', matched: 2, total: 9 });
    expect(list.groups[0]!.tasks[0]).toMatchObject({ blocksSpecification: { cause: 'draft' } });
  });

  it('lists a broken blocking Task as a Cannot start row, so the filter never opens empty', () => {
    const brokenStuck: AttentionItem = {
      ...stuckItem,
      taskIds: ['gone'],
      blocking: [{ taskId: 'gone', cause: 'broken' }],
    };
    const brokenItem: AttentionItem = {
      subject: { kind: 'task', specId: SPEC, taskId: 'gone' },
      reason: 'task-broken',
      actor: 'owner',
      action: 'restore-task',
      message: 'The files of the task are inconsistent: restore them from Git.',
    };
    const list = taskListOf(
      scenario({}, [brokenItem, brokenStuck], [{ taskId: 'gone', reason: 'missing-folder' }]),
      { blocking: 'specification' },
    );

    expect(list.groups).toEqual([
      expect.objectContaining({
        id: 'cannot-start',
        tasks: [
          {
            id: 'gone',
            status: { id: 'broken', label: 'Broken', lifecycle: 'blocked' },
            broken: { reason: 'missing-folder' },
            blocksSpecification: { cause: 'broken' },
            // Its own item: the row's overlay, as for a readable Task.
            attention: brokenItem,
          },
        ],
      }),
    ]);
    expect(list.filter).toEqual({ blocking: 'specification', matched: 1, total: 10 });

    const section = workspaceTasksOf(
      scenario({}, [brokenItem, brokenStuck], [{ taskId: 'gone', reason: 'missing-folder' }]),
    ).section;
    expect(section).toMatchObject({
      data: {
        overview: { stuck: [{ taskId: 'gone', cause: 'broken' }] },
        attention: [{ id: 'task-broken.gone', title: 'gone', priority: 'critical' }, {}],
      },
    });
  });

  it('shows nothing once nothing blocks the specification any more', () => {
    const list = taskListOf(scenario({}, [contextItem]), { blocking: 'specification' });

    expect(list.groups).toEqual([]);
    expect(list.filter).toEqual({ blocking: 'specification', matched: 0, total: 9 });
  });
});

/** Facts of the A3 example mixes (contract amendment A3), by kind. */
const kinds = {
  progress: () => facts({ position: { state: 'active', step: 'implement', attempt: 1 } }),
  ready: () => facts(),
  cannot: () =>
    blocked([
      { kind: 'context-unresolved', entries: [{ index: 0, kind: 'path', reason: 'not-found' }] },
    ]),
  waiting: (on = 'p-1') =>
    blocked([{ kind: 'dependencies', waitingFor: [on], unsatisfiable: [] }], {
      dependencyWait: { waitingFor: [on], unsatisfiable: [] },
    }),
  hold: () => blocked([{ kind: 'status', status: 'on-hold' }], { preparation: 'on-hold' }),
  done: () => facts({ position: { state: 'terminal', outcome: 'completed' }, startable: false }),
  cancelled: () => blocked([{ kind: 'status', status: 'cancelled' }], { preparation: 'cancelled' }),
} satisfies Record<string, (on?: string) => TaskFacts>;
type Kind = keyof typeof kinds;
const PREFIX: Record<Kind, string> = {
  progress: 'p',
  ready: 'r',
  cannot: 'c',
  waiting: 'w',
  hold: 'h',
  done: 'd',
  cancelled: 'x',
};

function mix(counts: Partial<Record<Kind, number>>, over: Record<string, TaskFacts> = {}) {
  const all: Record<string, TaskFacts> = {};
  for (const [kind, count] of Object.entries(counts) as [Kind, number][]) {
    for (let index = 1; index <= count; index += 1) {
      all[`${PREFIX[kind]}-${index}`] = kinds[kind]();
    }
  }

  return { ...all, ...over };
}

const heldBlocking = (taskId: string, dependents: string[]): AttentionItem => ({
  subject: { kind: 'task', specId: SPEC, taskId },
  reason: 'on-hold-blocking',
  actor: 'owner',
  action: 'resume-task',
  secondaryAction: 'cancel-task',
  message: `The task is on hold and holds up ${dependents.join(', ')}.`,
  blocks: { taskIds: dependents },
});

function preview(basis: ReturnType<typeof basisOf>) {
  const section = workspaceTasksOf(basis).section;
  if (section.state !== 'available') {
    throw new Error('unavailable');
  }

  return section.data.overview;
}

const shown = (overview: ReturnType<typeof preview>) =>
  overview.rows.map((row) => [row.groupId, row.tasks.map((task) => task.id), row.more]);

describe('the Overview preview of the A3 examples', () => {
  it('7 Tasks just after the breakdown: two rows per group, then how many more', () => {
    const overview = preview(basisOf(mix({ ready: 3, waiting: 4 })));

    expect(shown(overview)).toEqual([
      ['ready', ['r-1', 'r-2'], 1],
      ['waiting', ['w-1', 'w-2'], 2],
    ]);
    expect(overview.compact).toEqual([]);
  });

  it('12 Tasks: Done is a count, the other groups at most two rows', () => {
    const overview = preview(basisOf(mix({ progress: 3, ready: 2, waiting: 4, hold: 1, done: 2 })));

    expect(shown(overview)).toEqual([
      ['in-progress', ['p-1', 'p-2'], 1],
      ['ready', ['r-1', 'r-2'], 0],
      ['waiting', ['w-1', 'w-2'], 2],
      ['on-hold', ['h-1'], 0],
    ]);
    expect(overview.compact).toEqual([{ groupId: 'done', name: 'Done', count: 2 }]);
  });

  it('25 Tasks: the held Task two Tasks wait on carries its attention item', () => {
    const tasks = mix(
      { progress: 4, ready: 3, cannot: 1, waiting: 5, hold: 1, done: 10, cancelled: 1 },
      { 'w-4': kinds.waiting('h-1'), 'w-5': kinds.waiting('h-1') },
    );
    const overview = preview(basisOf(tasks, [heldBlocking('h-1', ['w-4', 'w-5'])]));

    expect(shown(overview)).toEqual([
      ['in-progress', ['p-1', 'p-2'], 2],
      ['ready', ['r-1', 'r-2'], 1],
      ['cannot-start', ['c-1'], 0],
      ['waiting', ['w-1', 'w-2'], 3],
      ['on-hold', ['h-1'], 0],
    ]);
    expect(overview.rows.flatMap((row) => row.tasks)).toHaveLength(8);
    expect(overview.compact).toEqual([
      { groupId: 'done', name: 'Done', count: 10 },
      { groupId: 'cancelled', name: 'Cancelled', count: 1 },
    ]);
    expect(overview.rows.find((row) => row.groupId === 'on-hold')?.tasks[0]).toMatchObject({
      status: { id: 'on-hold' },
      attention: { reason: 'on-hold-blocking', blocks: { taskIds: ['w-4', 'w-5'] } },
    });
    // The held Task's line is worded from its facts: the titles of the Tasks it holds up come
    // with the Overview, though the Overview lists neither.
    expect(overview.taskTitles).toMatchObject({ 'w-4': 'Title w-4', 'w-5': 'Title w-5' });
  });
});

describe('the titles of the Tasks the facts name', () => {
  it('come with a filtered list for the Tasks it names but does not list, and only those', () => {
    const tasks = mix(
      { progress: 1, waiting: 1, hold: 1, done: 1 },
      { 'w-1': kinds.waiting('h-1') },
    );
    const list = taskListOf(basisOf(tasks, [heldBlocking('h-1', ['w-1'])]), { group: 'on-hold' });

    expect(groupIds(list.groups)).toEqual({ 'on-hold': ['h-1'] });
    expect(list.taskTitles).toEqual({ 'w-1': 'Title w-1' });
  });

  it("come with the Overview for the Tasks the Specification's attention names", () => {
    const item: AttentionItem = {
      subject: { kind: 'task', specId: SPEC, taskId: 'r-1' },
      reason: 'dependency-unsatisfiable',
      actor: 'owner',
      action: 'restore-task',
      secondaryAction: 'edit-dependencies',
      message:
        'It depends on broken tasks: d-1. Restore their files from Git, or edit its dependencies.',
      taskIds: ['d-1'],
      brokenTaskIds: ['d-1'],
    };
    const section = workspaceTasksOf(basisOf(mix({ ready: 1, done: 1 }), [item])).section;
    const data = section.state === 'available' ? section.data : undefined;

    expect(data?.attention[0]).toMatchObject({
      code: 'dependency-unsatisfiable',
      brokenTaskIds: ['d-1'],
    });
    expect(data?.overview.taskTitles).toEqual({ 'd-1': 'Title d-1' });
  });

  it('are absent when the facts name no Task', () => {
    const list = taskListOf(basisOf(mix({ done: 2 })), {});

    expect(list.taskTitles).toBeUndefined();
  });
});

/** Every Task in one group, so the order compares Tasks of every kind. */
const ONE_GROUP = parseDashboardGrouping({
  groups: [{ id: 'all', name: 'All', summary: 'row', collapsed: false, when: {} }],
  other: { id: 'other', name: 'Other', summary: 'row', collapsed: false },
});

describe('the importance order inside a group', () => {
  it('puts attention first, then a held Task others wait on, then the rest in Task order', () => {
    const tasks = {
      'h-a': kinds.hold(),
      'h-b': kinds.hold(),
      'h-c': kinds.hold(),
      'w-1': kinds.waiting('h-b'),
      'w-2': kinds.waiting('h-c'),
    };
    const basis = basisOf(tasks, [heldBlocking('h-c', ['w-2'])]);

    // One comparator for the Tasks page and the preview.
    expect(groupIds(taskListOf(basis, {}).groups)['on-hold']).toEqual(['h-c', 'h-b', 'h-a']);
    expect(shown(preview(basis))).toContainEqual(['on-hold', ['h-c', 'h-b'], 1]);
  });

  it('ranks in progress after held-with-dependents in a mixed group, stable otherwise', () => {
    const tasks = {
      'a-ready': kinds.ready(),
      'b-progress': kinds.progress(),
      'c-cannot': kinds.cannot(),
      'd-waiting': kinds.waiting('c-cannot'),
      'e-ready': kinds.ready(),
      'f-attention': kinds.ready(),
    };
    const item: AttentionItem = {
      ...contextItem,
      subject: { kind: 'task', specId: SPEC, taskId: 'f-attention' },
    };

    expect(groupIds(taskListOf(basisOf(tasks, [item]), {}, ONE_GROUP).groups).all).toEqual([
      'f-attention',
      'c-cannot',
      'b-progress',
      'a-ready',
      'd-waiting',
      'e-ready',
    ]);
  });

  it('never ranks a cancelled Task up for its dependents: it holds nothing up', () => {
    const tasks = {
      'a-ready': kinds.ready(),
      'b-cancelled': kinds.cancelled(),
      'c-waiting': kinds.waiting('b-cancelled'),
    };

    expect(groupIds(taskListOf(basisOf(tasks), {}, ONE_GROUP).groups).all).toEqual([
      'a-ready',
      'b-cancelled',
      'c-waiting',
    ]);
  });

  it('keeps the Engine id order on ties, broken Tasks in their place', () => {
    const own = (taskId: string): AttentionItem => ({
      ...contextItem,
      subject: { kind: 'task', specId: SPEC, taskId },
    });
    const basis = basisOf(
      { 'a-attention': kinds.ready(), 'c-attention': kinds.ready() },
      [own('a-attention'), own('c-attention')],
      [{ taskId: 'b-gone', reason: 'missing-folder' }],
    );

    expect(groupIds(taskListOf(basis, {}, ONE_GROUP).groups).all).toEqual([
      'a-attention',
      'b-gone',
      'c-attention',
    ]);
  });

  it("carries the Specification's escalation item on the Task row it names", () => {
    const escalated: AttentionItem = {
      subject: { kind: 'specification', specId: SPEC },
      step: 'implementation',
      reason: 'task-escalated',
      actor: 'owner',
      action: 'review-tasks',
      message: 'h-b escalated: it needs a decision.',
      taskIds: ['h-b'],
    };
    const basis = basisOf({ 'h-a': kinds.hold(), 'h-b': kinds.hold() }, [escalated]);
    const rows = taskListOf(basis, {}).groups.flatMap((group) => group.tasks);

    expect(rows.map((row) => [row.id, row.attention?.reason])).toEqual([
      ['h-b', 'task-escalated'],
      ['h-a', undefined],
    ]);
  });
});

describe('the group filter', () => {
  it('keeps only the Tasks of that group, with how many match out of all', () => {
    const basis = basisOf(mix({ progress: 1, waiting: 2, done: 1 }));

    const list = taskListOf(basis, { group: 'waiting' });
    expect(groupIds(list.groups)).toEqual({ waiting: ['w-1', 'w-2'] });
    expect(list.filter).toEqual({ group: 'waiting', matched: 2, total: 4 });

    // A group with no Task now (or no such group) opens empty, never another group.
    const empty = taskListOf(basis, { group: 'on-hold' });
    expect(empty.groups).toEqual([]);
    expect(empty.filter).toEqual({ group: 'on-hold', matched: 0, total: 4 });
  });
});

describe('changesRequested projection', () => {
  const workflowDefinition = {
    steps: [
      {
        id: 'implement',
        title: 'Implement',
        kind: 'work',
        transitions: [
          {
            id: 'done',
            label: 'Ready',
            target: { kind: 'step', step: 'review' },
            feedback: 'optional',
            annotations: { escalate: false },
          },
        ],
      },
      {
        id: 'review',
        title: 'Review',
        kind: 'work',
        transitions: [
          {
            id: 'pass',
            label: 'Pass',
            result: 'pass',
            target: { kind: 'done' },
            feedback: 'optional',
            annotations: { escalate: false },
          },
          {
            id: 'fail',
            label: 'Fail',
            result: 'fail',
            target: { kind: 'step', step: 'implement' },
            feedback: 'required',
            annotations: { escalate: false },
          },
        ],
      },
    ],
  };

  function basisWithRuns(
    entries: {
      taskId: string;
      facts: TaskFacts;
      attempts: unknown[];
    }[],
    definition: object = workflowDefinition,
  ) {
    const all: Record<string, TaskFacts> = {};
    const tasks = entries.map(({ taskId, facts: taskFacts, attempts }) => {
      all[taskId] = taskFacts;

      return {
        record: {
          taskId,
          title: `Title ${taskId}`,
          type: 'implementation',
          dependsOn: [],
          run: {
            workflow: { id: 'flow', revision: 'r1' },
            position: taskFacts.position,
            attempts,
            returns: [],
          },
        },
        definition,
      };
    });
    const inspection = {
      specId: SPEC,
      tasks,
      brokenTasks: [],
      attention: [],
    } as unknown as ExecutionInspection;
    const reading = {
      specId: SPEC,
      inspection,
      broken: [],
      facts: {
        get: (taskId: string) => all[taskId],
        [Symbol.iterator]: () => Object.entries(all)[Symbol.iterator](),
      },
      progress: { total: tasks.length, completed: 0, inProgress: tasks.length, onHold: 0 },
    } as unknown as ExecutionReading;

    const workflowCatalogue = {
      taskType: (id: string) => catalogue.taskType(id),
      workflow: (id: string) => (id === 'flow' ? definition : undefined),
    } as unknown as ExecutionCatalogue;

    return {
      specId: SPEC,
      catalogue: workflowCatalogue,
      reading,
    } as unknown as Parameters<typeof taskListOf>[0];
  }

  const attempt = (
    sequence: number,
    step: string,
    transitionId: string,
    endedAt: string,
    extra: object = {},
  ) => ({
    step,
    attempt: 1,
    sequence,
    startedAt: endedAt,
    endedAt,
    actor: { class: 'human', details: { actorId: 'owner', trust: 'local' } },
    outcome: {
      kind: 'transition',
      transition: transitionId,
      ...(transitionId === 'fail' ? { result: 'fail' } : {}),
      artifacts: [],
    },
    ...extra,
  });

  it('marks changesRequested for rejected and returning results even beyond a 10-task recent window', () => {
    const extraTasks = Array.from({ length: 12 }, (_, index) => ({
      taskId: `other-${String(index).padStart(2, '0')}`,
      facts: facts({ position: { state: 'ready', step: 'review' } }),
      attempts: [
        attempt(1, 'implement', 'done', `2026-12-01T12:${String(index).padStart(2, '0')}:00.000Z`),
      ],
    }));

    const basis = basisWithRuns([
      ...extraTasks,
      {
        taskId: 't-rejected',
        facts: facts({ position: { state: 'ready', step: 'implement' } }),
        attempts: [
          attempt(1, 'implement', 'done', '2026-12-01T08:00:00.000Z', {
            confirmation: {
              state: 'rejected',
              at: '2026-12-01T08:05:00.000Z',
              actor: { actorId: 'owner' },
            },
          }),
        ],
      },
      {
        taskId: 't-failed',
        facts: facts({ position: { state: 'ready', step: 'implement' } }),
        attempts: [attempt(1, 'review', 'fail', '2026-12-01T08:10:00.000Z')],
      },
    ]);

    const rows = taskListOf(basis, {}).groups.flatMap((group) => group.tasks);
    const byId = new Map(rows.map((row) => [row.id, row]));
    expect(byId.get('t-rejected')).toMatchObject({ changesRequested: true });
    expect(byId.get('t-failed')).toMatchObject({ changesRequested: true });
  });

  type Returned = readonly [result: string, feedback: 'optional' | 'required', verdict?: string];

  it.each<[string, Returned, Returned, true | undefined]>([
    [
      'a declared verdict returns the work, whatever the result is called',
      ['send-back', 'optional', 'returns'],
      ['good', 'optional', 'passes'],
      true,
    ],
    [
      'no verdict is declared and only this result needs feedback',
      ['rework', 'required'],
      ['good', 'optional'],
      true,
    ],
    [
      'a result called `fail` is declared to pass the work',
      ['fail', 'required', 'passes'],
      ['good', 'optional', 'returns'],
      undefined,
    ],
  ])('reads changesRequested from the verdict: %s', (_name, taken, other, expected) => {
    const transition = ([result, feedback, verdict]: Returned) => ({
      id: result,
      result,
      target: { kind: 'step', step: 'implement' },
      feedback,
      annotations: { escalate: false, ...(verdict ? { verdict } : {}) },
    });
    const [implement, review] = workflowDefinition.steps;
    const basis = basisWithRuns(
      [
        {
          taskId: 't-review',
          facts: facts({ position: { state: 'ready', step: 'implement' } }),
          attempts: [
            attempt(1, 'review', taken[0], '2026-12-01T08:00:00.000Z', {
              outcome: {
                kind: 'transition',
                transition: taken[0],
                result: taken[0],
                artifacts: [],
              },
            }),
          ],
        },
      ],
      { steps: [implement, { ...review, transitions: [transition(taken), transition(other)] }] },
    );

    const row = taskListOf(basis, {}).groups.flatMap((group) => group.tasks)[0];
    expect(row).toBeDefined();
    expect(row && 'changesRequested' in row ? row.changesRequested : undefined).toBe(expected);
  });

  it('clears changesRequested after a subsequent confirmed/pass result', () => {
    const basis = basisWithRuns([
      {
        taskId: 't-cleared',
        facts: facts({ position: { state: 'ready', step: 'review' } }),
        attempts: [
          attempt(1, 'review', 'fail', '2026-12-01T08:00:00.000Z'),
          attempt(2, 'implement', 'done', '2026-12-01T09:00:00.000Z', {
            confirmation: {
              state: 'confirmed',
              at: '2026-12-01T09:05:00.000Z',
              actor: { actorId: 'owner' },
            },
          }),
        ],
      },
    ]);

    const row = taskListOf(basis, {}).groups.flatMap((group) => group.tasks)[0];
    expect(row && 'changesRequested' in row ? row.changesRequested : undefined).toBeUndefined();
  });

  it('clears changesRequested when the current step no longer matches the handed-to step', () => {
    const basis = basisWithRuns([
      {
        taskId: 't-moved',
        facts: facts({ position: { state: 'ready', step: 'review' } }),
        attempts: [
          attempt(1, 'implement', 'done', '2026-12-01T08:00:00.000Z', {
            confirmation: {
              state: 'rejected',
              at: '2026-12-01T08:05:00.000Z',
              actor: { actorId: 'owner' },
            },
          }),
        ],
      },
    ]);

    const row = taskListOf(basis, {}).groups.flatMap((group) => group.tasks)[0];
    expect(row && 'changesRequested' in row ? row.changesRequested : undefined).toBeUndefined();
  });

  it('projects agent-only steps from the real engine startableNextStep with human: false', () => {
    const step = {
      kind: 'work' as const,
      id: 'implement',
      title: 'Implementation',
      purpose: 'Implement the task',
      executors: ['agent'] as const,
      annotations: { interaction: 'autonomous' as const },
      archetype: 'implementer',
      transitions: [
        { id: 'done', label: 'Done', result: 'pass' as const, target: { kind: 'end' as const } },
      ],
    };
    const definition = {
      id: 'task-wf',
      title: 'Task workflow',
      version: 1,
      revision: 'rev-1',
      entryStep: 'implement',
      steps: [step],
    };
    const realCatalogue = {
      taskType: (id: string) =>
        id === 'implementation' ? { id, title: 'Implementation', workflow: 'task-wf' } : undefined,
      workflow: (id: string) => (id === 'task-wf' || id === 'flow' ? definition : undefined),
      archetype: (id: string) =>
        id === 'implementer'
          ? {
              id,
              title: 'Implementer',
              defaultProvider: 'claude',
              defaultModel: 'claude-sonnet',
              defaultEffort: 'high',
            }
          : undefined,
      provider: (id: string) =>
        id === 'claude' ? { id, title: 'Claude', readiness: 'ready' } : undefined,
    } as unknown as ExecutionCatalogue;

    const engineNext = startableNextStep(step as never, realCatalogue, {
      definition: definition as never,
    });
    expect(engineNext.human).toBe(false);

    const base = basisWithRuns([
      {
        taskId: 't-agent-only',
        facts: facts(),
        attempts: [],
      },
    ]);
    const entry = base.reading.inspection.tasks[0] as unknown as { definition: unknown };
    entry.definition = definition;
    const basis = {
      ...base,
      catalogue: realCatalogue,
    } as unknown as Parameters<typeof taskListOf>[0];

    const row = taskListOf(basis, {}).groups.flatMap((group) => group.tasks)[0];
    expect(row && 'nextExecution' in row ? row.nextExecution : undefined).toMatchObject({
      human: false,
      step: { id: 'implement', title: 'Implementation' },
      agent: engineNext.agent,
    });
  });
});
