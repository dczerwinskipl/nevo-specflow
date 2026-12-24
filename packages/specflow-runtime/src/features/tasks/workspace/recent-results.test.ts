import { RecentResultsSchema } from '@nevo/specflow-contracts/specs/workspace';
import { Value } from 'typebox/value';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { InspectionBasis } from '../engine/projection';
import type { TaskEngine } from '../engine/sources';
import { createEngineWorkspaceTasks } from './engine-contribution';
import { workspaceRecentResultsOf } from './recent-results';

const SPEC = 'spec-1';
const agent = {
  class: 'agent',
  details: {
    provider: 'claude',
    providerTitle: 'Claude Code',
    model: 'claude-opus-5-5',
    sessionId: '00000000-0000-4000-8000-000000000001',
  },
} as const;
const person = { class: 'human', details: { actorId: 'owner', trust: 'local' } } as const;

const transition = (id: string) => ({ kind: 'transition', transition: id, artifacts: [] });
const run = (attempts: unknown[], workflow = 'flow') => ({
  workflow: { id: workflow, revision: 'r1' },
  position: { state: 'ready', step: 'review' },
  attempts,
  returns: [],
});
const done = (endedAt: string, actor: unknown, extra: object = {}) => ({
  step: 'implement',
  attempt: 1,
  sequence: 1,
  startedAt: endedAt,
  endedAt,
  actor,
  outcome: transition('done'),
  ...extra,
});

const flow = {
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
          annotations: { verdict: 'passes' },
        },
      ],
    },
    { id: 'review', title: 'Review', kind: 'work', transitions: [] },
  ],
};

/**
 * One Engine reading: the Specification's run and `tasks` Tasks, each with one finished attempt, the
 * first by an agent launched with an effort.
 */
function basis(tasks: number): InspectionBasis {
  const entries = Array.from({ length: tasks }, (_, index) => ({
    record: {
      taskId: `task-${String(index)}`,
      title: `Task ${String(index)}`,
      run: run([
        done(
          `2026-12-01T10:${String(index).padStart(2, '0')}:00.000Z`,
          index === 0 ? agent : person,
          index === 0
            ? {
                hostData: {
                  kind: 'agent-attempt',
                  attemptId: 'a',
                  workspaceId: 'w',
                  launch: { session: 'fresh', effort: 'high' },
                },
              }
            : {},
        ),
      ]),
    },
  }));
  const inspection = {
    specId: SPEC,
    specification: {
      record: { specId: SPEC, run: run([done('2026-12-01T09:00:00.000Z', person)]) },
      // The Specification's pinned workflow changed: titles fall back to step ids.
      definitionChanged: true,
    },
    tasks: entries,
    brokenTasks: [],
    attention: [],
  };

  return {
    projectId: 'project',
    workspaceId: 'workspace',
    specificationTitle: 'Spec',
    catalogue: {
      workflow: (id: string) => (id === 'flow' ? flow : undefined),
      taskType: () => undefined,
    },
    inspection,
    reading: {
      inspection,
      actions: new Map(),
      facts: new Map(),
      broken: [],
      progress: { completed: 0, total: tasks, cancelled: 0, ended: 0, onHold: 0 },
      preparation: 'prepared',
    },
  } as unknown as InspectionBasis;
}

const inspections = vi.hoisted(() => ({ count: 0, tasks: 0 }));

vi.mock('../engine/sources', async (original) => ({
  ...(await original<typeof import('../engine/sources')>()),
  inspectSpecification: () => {
    inspections.count += 1;

    return Promise.resolve(basis(inspections.tasks));
  },
}));

describe('workspaceRecentResultsOf', () => {
  it('maps the Engine results of the reading to the workspace contract', () => {
    const results = workspaceRecentResultsOf(basis(2));

    expect(Value.Check(RecentResultsSchema, results)).toBe(true);
    expect(results.hasMore).toBe(false);
    expect(results.items.map((item) => item.subject)).toEqual([
      { kind: 'task', taskId: 'task-1', taskTitle: 'Task 1' },
      { kind: 'task', taskId: 'task-0', taskTitle: 'Task 0' },
      { kind: 'specification' },
    ]);
    const [manual, byAgent, specification] = results.items;
    expect(manual).toMatchObject({ actor: { actorId: 'owner' }, hasFeedback: false });
    expect(manual).not.toHaveProperty('sessionId');
    expect(byAgent).toMatchObject({
      step: { id: 'implement', title: 'Implement' },
      transition: { id: 'done', label: 'Ready', verdict: 'passes' },
      target: { kind: 'step', step: { id: 'review', title: 'Review' } },
      actor: {
        provider: 'claude',
        providerTitle: 'Claude Code',
        model: 'claude-opus-5-5',
        effort: 'high',
      },
      sessionId: agent.details.sessionId,
    });
    expect(specification).toMatchObject({
      step: { id: 'implement', title: 'implement' },
      target: { kind: 'step', step: { id: 'review', title: 'review' } },
    });
    expect(specification?.transition).toEqual({ id: 'done' });
  });
});

describe('the workspace tasks section', () => {
  const source: TaskEngine = {
    openWorkflow: () => Promise.reject(new Error('the section reads only through its one reading')),
    specification: () => Promise.reject(new Error('unexpected')),
    mainDocument: () => Promise.reject(new Error('unexpected')),
  };

  beforeEach(() => {
    inspections.count = 0;
  });

  it.each([1, 12])(
    'makes one Engine reading for %i Tasks and fills recentResults from it',
    async (tasks) => {
      inspections.tasks = tasks;

      const { section } = await createEngineWorkspaceTasks(source)(SPEC);

      expect(inspections.count).toBe(1);
      expect(section.state).toBe('available');
      if (section.state === 'available') {
        expect(section.data.recentResults.items).toHaveLength(Math.min(tasks + 1, 10));
        expect(section.data.recentResults.hasMore).toBe(tasks + 1 > 10);
      }
    },
  );

  describe('with the attempt commits', () => {
    const SHA = 'c'.repeat(40);
    const itemsOf = (
      section: Awaited<ReturnType<ReturnType<typeof createEngineWorkspaceTasks>>>['section'],
    ) => (section.state === 'available' ? section.data.recentResults.items : []);

    beforeEach(() => {
      inspections.tasks = 2;
    });

    it("carries an agent result's commit and asks nothing for a person's", async () => {
      const commits = vi.fn(() =>
        Promise.resolve(new Map([['a', { sha: SHA, workInProgress: true as const }]])),
      );

      const { section } = await createEngineWorkspaceTasks(source, undefined, commits)(SPEC);

      // Only the agent attempt (task-0's) is looked up; the person's results are not.
      expect(commits).toHaveBeenCalledExactlyOnceWith(SPEC, ['a']);
      const items = itemsOf(section);
      expect(Value.Check(RecentResultsSchema, { items, hasMore: false })).toBe(true);
      expect(items.map((item) => item.commit)).toEqual([
        undefined,
        { sha: SHA, workInProgress: true },
        undefined,
      ]);
    });

    it('omits the commit when its read fails, and the section stays available', async () => {
      const commits = vi.fn(() => Promise.reject(new Error('journal unreadable')));

      const { section } = await createEngineWorkspaceTasks(source, undefined, commits)(SPEC);

      expect(section.state).toBe('available');
      expect(itemsOf(section).some((item) => item.commit !== undefined)).toBe(false);
    });

    it('serves a committed result from its cache: one read for two workspace reads', async () => {
      const commits = vi.fn(() => Promise.resolve(new Map([['a', { sha: SHA }]])));
      const read = createEngineWorkspaceTasks(source, undefined, commits);

      const first = itemsOf((await read(SPEC)).section);
      const second = itemsOf((await read(SPEC)).section);

      expect(commits).toHaveBeenCalledOnce();
      expect(second[1]?.commit).toEqual({ sha: SHA });
      expect(second).toEqual(first);
    });

    it('reads an attempt again while it has no commit', async () => {
      const commits = vi.fn(() => Promise.resolve(new Map()));
      const read = createEngineWorkspaceTasks(source, undefined, commits);

      await read(SPEC);
      await read(SPEC);

      expect(commits).toHaveBeenCalledTimes(2);
    });
  });
});
