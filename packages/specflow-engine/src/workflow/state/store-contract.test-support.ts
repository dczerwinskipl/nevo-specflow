import type { AgentNote, AgentNoteEvent } from '@nevo/specflow-contracts/documents';
import { describe, expect, it } from 'vitest';

import { TASK_MAIN_DOCUMENT, type TaskManifest } from '../../tasks/resource/model';
import type { FindingDecision } from './finding-decision';
import { FEEDBACK_MAX } from '../limits';
import { decisionEntriesOf } from './decision-requests';
import type { WorkflowDefinition } from '../definitions/model';
import {
  newWorkflowRun,
  type AttemptRecord,
  type SpecificationExecutionRecord,
  type TaskRunRecord,
} from './model';
import { runProfileOf } from './run-profile';
import type { ExecutionChange, ExecutionSnapshot, WorkflowStore } from './store';

/**
 * The behaviour every {@link WorkflowStore} shares, run against the memory store and the filesystem
 * store so the operations' tests (memory) and production (filesystem) see the same contract.
 */

export const SPEC = '0b9d2f9e-4f1c-4a8e-9d55-5f2b6c1a7e10';
export const OTHER_SPEC = '6f3c1d2e-8a4b-4c5d-9e6f-7a8b9c0d1e2f';

/** A one-step workflow, as compiled: what the runs of these tests carry. */
export const compiledWorkflow = (
  id: string,
  subject: 'specification' | 'task',
): WorkflowDefinition => ({
  id,
  version: 1,
  title: id,
  description: 'A test workflow.',
  entryStep: 'work',
  steps: [
    {
      id: 'work',
      title: 'Work',
      purpose: 'Do the work.',
      kind: 'work',
      executors: ['agent', 'human'],
      transitions: [
        {
          id: 'done',
          target: { kind: 'terminal', outcome: 'completed' },
          continuation: 'owner-action',
          feedback: 'optional',
          annotations: { effects: [], escalate: false },
        },
      ],
      annotations: { interaction: 'autonomous' },
    },
  ],
  returns: [],
  annotations: { subject },
});

/** A Specification run ready on `step`. */
export const record = (step: string, specId = SPEC): SpecificationExecutionRecord => ({
  specId,
  archetype: 'feature',
  taskTypes: ['*'],
  run: {
    ...newWorkflowRun(compiledWorkflow('specification-standard', 'specification')),
    position: { state: 'ready', step },
  },
});

/** A `ready` Task drafted by the first breakdown, with only its `task` document. */
export const manifest = (taskId: string, title = taskId): TaskManifest => ({
  id: taskId,
  title,
  type: 'implementation',
  status: 'ready',
  dependsOn: [],
  origin: { kind: 'produced', step: 'breakdown', attempt: 1 },
  documents: [{ ...TASK_MAIN_DOCUMENT }],
});

/** A not-started run record of a Task. */
export const runRecord = (taskId: string, specId = SPEC): TaskRunRecord => ({
  specId,
  taskId,
  run: newWorkflowRun(compiledWorkflow('task-standard', 'task')),
});

/** An agent note of the first breakdown attempt, created at `createdAt`. */
export const agentNote = (id: string, createdAt: string): AgentNote => ({
  schemaVersion: 1,
  id,
  kind: 'issue',
  title: `Note ${id.slice(0, 4)}`,
  body: 'The login form ignores the locale.',
  source: { step: 'breakdown', attempt: 1, attemptId: 'attempt-1', sessionId: 'session-1' },
  target: {},
  refs: [{ path: 'src/login.ts', line: 3 }],
  createdAt,
  actor: { provider: 'claude' },
});

/** An owner's event of a note's lifecycle (`change` resolve by default) at `at`. */
export const agentNoteEvent = (
  id: string,
  noteId: string,
  at: string,
  change: AgentNoteEvent['change'] = {
    kind: 'resolve',
    resolution: 'already-addressed',
    reason: 'Fixed earlier.',
  },
  previous: string | null = null,
): AgentNoteEvent => ({
  schemaVersion: 1,
  id,
  noteId,
  previous,
  at,
  author: { kind: 'owner', actorId: 'local:ann', trust: 'local' },
  change,
});

export const endedAttempt = (
  attempt: number,
  sequence = attempt,
  feedback?: string,
): AttemptRecord => ({
  step: 'requirements',
  attempt,
  sequence,
  startedAt: '2026-11-05T10:00:00.000Z',
  endedAt: '2026-11-05T10:00:01.000Z',
  outcome: {
    kind: 'transition',
    transition: 'agreed',
    ...(feedback !== undefined ? { feedback } : {}),
    artifacts: [],
  },
});

/**
 * The change that creates `manifests` in a store without Tasks: the index lists them, each gets its
 * manifest and initial `task.md`, and, with `runs`, its run record.
 */
export function creating(
  manifests: readonly TaskManifest[],
  options: { readonly runs?: boolean; readonly index?: string | null } = {},
): ExecutionChange {
  return {
    index: {
      expected: options.index ?? null,
      next: { tasks: manifests.map((entry) => ({ id: entry.id })) },
    },
    manifests: manifests.map((next) => ({ taskId: next.id, expected: null, next })),
    documents: manifests.map((next) => ({
      taskId: next.id,
      path: 'task.md',
      text: `# ${next.title}\n`,
    })),
    ...(options.runs === false
      ? {}
      : {
          runs: manifests.map((next) => ({
            taskId: next.id,
            expected: null,
            next: runRecord(next.id),
          })),
        }),
  };
}

export const EMPTY: ExecutionSnapshot = {
  specId: SPEC,
  manifests: [],
  runs: [],
  folders: [],
  issues: [],
};

export function describeWorkflowStoreContract(name: string, create: () => WorkflowStore): void {
  describe(`${name}: workflow store contract`, () => {
    const seeded = async () => {
      const store = create();
      await store.apply(SPEC, {
        specification: { expected: null, next: record('requirements') },
        ...creating([manifest('web'), manifest('api')]),
      });

      return store;
    };

    it('stores a new run only with the definition it starts with, and keeps it', async () => {
      const store = create();
      const { definition, ...run } = record('requirements').run;
      const stored = async () => (await store.read(SPEC)).specification;
      await expect(
        store.apply(SPEC, {
          specification: { expected: null, next: { ...record('requirements'), run } },
        }),
      ).rejects.toMatchObject({ code: 'WORKFLOW_STATE_CORRUPT' });
      expect(await stored()).toBeUndefined();

      await store.apply(SPEC, { specification: { expected: null, next: record('requirements') } });
      const { value, revision } = (await stored())!;
      expect(value.run.definition).toEqual(definition);
      const other = compiledWorkflow('another', 'specification');
      for (const changed of [
        run,
        { ...value.run, definition: other },
        { ...value.run, ...newWorkflowRun({ ...definition!, title: 'Changed' }) },
      ]) {
        await expect(
          store.apply(SPEC, {
            specification: { expected: revision, next: { ...value, run: changed } },
          }),
        ).rejects.toMatchObject({ code: 'WORKFLOW_STATE_CORRUPT' });
      }

      expect((await stored())?.value.run.definition).toEqual(definition);
    });

    it('reads back what it applied and accepts writes at the read revision', async () => {
      const store = await seeded();
      const snapshot = await store.read(SPEC);
      expect(snapshot.specification?.value).toEqual(record('requirements'));
      expect(snapshot.index?.value).toEqual({ tasks: [{ id: 'web' }, { id: 'api' }] });
      // Manifests in index order, runs and folders in id order.
      expect(snapshot.manifests.map((entry) => entry.value)).toEqual([
        manifest('web'),
        manifest('api'),
      ]);
      expect(snapshot.runs.map((entry) => entry.value)).toEqual([
        runRecord('api'),
        runRecord('web'),
      ]);
      expect(snapshot.folders).toEqual(['api', 'web']);
      expect(snapshot.issues).toEqual([]);
      expect(await store.read(OTHER_SPEC)).toEqual({ ...EMPTY, specId: OTHER_SPEC });

      await store.apply(SPEC, {
        specification: {
          expected: snapshot.specification?.revision ?? null,
          next: record('solution'),
        },
        manifests: [
          {
            taskId: 'api',
            expected: snapshot.manifests[1]?.revision ?? null,
            next: manifest('api', 'API'),
          },
        ],
      });
      const next = await store.read(SPEC);
      expect(next.specification?.value.run.position).toEqual({ state: 'ready', step: 'solution' });
      expect(next.manifests.map((entry) => entry.value.title)).toEqual(['web', 'API']);
      expect(next.runs).toEqual(snapshot.runs);
    });

    it('refuses writes planned against another revision and writes nothing', async () => {
      const store = await seeded();
      const before = await store.read(SPEC);

      for (const change of [
        { specification: { expected: null, next: record('solution') } },
        { index: { expected: 'f'.repeat(64), next: { tasks: [] } } },
        {
          manifests: [
            {
              taskId: 'web',
              expected: before.manifests[0]?.revision ?? null,
              next: manifest('web', 'x'),
            },
            { taskId: 'api', expected: 'f'.repeat(64), next: manifest('api', 'y') },
          ],
        },
        { runs: [{ taskId: 'api', expected: null, next: runRecord('api') }] },
      ] satisfies ExecutionChange[]) {
        await expect(store.apply(SPEC, change)).rejects.toMatchObject({
          code: 'WORKFLOW_STATE_CONFLICT',
        });
      }

      expect(await store.read(SPEC)).toEqual(before);
    });

    const draftWithRun = (): ExecutionChange => {
      const change = creating([{ ...manifest('api'), status: 'draft' }]);
      const run = runRecord('api');

      return {
        ...change,
        runs: [
          {
            taskId: 'api',
            expected: null,
            next: {
              ...run,
              run: {
                ...run.run,
                position: { state: 'ready', step: 'implement' },
                attempts: [{ ...endedAttempt(1), step: 'implement' }],
              },
            },
          },
        ],
      };
    };

    it.each<[string, () => ExecutionChange]>([
      [
        'a valid Specification next to a Task over the title limit',
        () => ({
          specification: { expected: null, next: record('requirements') },
          ...creating([manifest('api', 'x'.repeat(201))]),
        }),
      ],
      [
        'a Task with an unknown status',
        () => creating([{ ...manifest('api'), status: 'blocked' } as unknown as TaskManifest]),
      ],
      [
        'a Task manifest without its task document',
        () =>
          creating([
            { ...manifest('api'), documents: [{ id: 'notes', path: 'notes.md', type: 'note' }] },
          ]),
      ],
      [
        'a manifest write naming another Task',
        () => ({
          ...creating([manifest('api')]),
          manifests: [{ taskId: 'api', expected: null, next: manifest('web') }],
        }),
      ],
      [
        'a run write naming another Task',
        () => ({
          ...creating([manifest('api')]),
          runs: [{ taskId: 'api', expected: null, next: runRecord('web') }],
        }),
      ],
      [
        'a Task run of another Specification',
        () => ({
          ...creating([manifest('api')]),
          runs: [{ taskId: 'api', expected: null, next: runRecord('api', OTHER_SPEC) }],
        }),
      ],
      [
        'a Specification record of another Specification',
        () => ({ specification: { expected: null, next: record('requirements', OTHER_SPEC) } }),
      ],
      [
        'an active position without its attempt',
        () => ({
          specification: {
            expected: null,
            next: {
              ...record('requirements'),
              run: {
                ...record('requirements').run,
                position: { state: 'active', step: 'requirements', attempt: 1 },
              },
            },
          },
        }),
      ],
      [
        'a run record of a Task that is not registered',
        () => ({ runs: [{ taskId: 'api', expected: null, next: runRecord('api') }] }),
      ],
      [
        'a Task folder the index does not list',
        () => ({ ...creating([manifest('api')]), index: { expected: null, next: { tasks: [] } } }),
      ],
      [
        'an index entry without its manifest',
        () => ({ index: { expected: null, next: { tasks: [{ id: 'api' }] } } }),
      ],
      [
        'a dependency on a Task that is not registered',
        () => creating([{ ...manifest('api'), dependsOn: ['web'] }]),
      ],
      [
        'a dependency cycle',
        () =>
          creating([
            { ...manifest('api'), dependsOn: ['web'] },
            { ...manifest('web'), dependsOn: ['api'] },
          ]),
      ],
      ['a draft that ran', draftWithRun],
      [
        'a document path outside the Task folder',
        () => ({
          ...creating([manifest('api')]),
          documents: [{ taskId: 'api', path: '../overview.md', text: 'x' }],
        }),
      ],
    ])('writes nothing for %s', async (_name, change) => {
      const store = create();

      await expect(store.apply(SPEC, change())).rejects.toMatchObject({
        code: 'WORKFLOW_STATE_CORRUPT',
      });
      expect(await store.read(SPEC)).toEqual(EMPTY);
    });

    it('lists the files of a Task folder and removes the whole folder with the Task', async () => {
      const store = create();
      const api: TaskManifest = {
        ...manifest('api'),
        documents: [{ ...TASK_MAIN_DOCUMENT }, { id: 'notes', path: 'notes/a.md', type: 'note' }],
      };
      const created = creating([api], { runs: false });
      await store.apply(SPEC, {
        ...created,
        documents: [...(created.documents ?? []), { taskId: 'api', path: 'notes/a.md', text: 'x' }],
      });

      expect(await store.taskFiles(SPEC, 'api')).toEqual(['notes/a.md', 'task.md', 'task.yaml']);
      const snapshot = await store.read(SPEC);
      await store.apply(SPEC, {
        index: { expected: snapshot.index?.revision ?? null, next: { tasks: [] } },
        manifests: [
          { taskId: 'api', expected: snapshot.manifests[0]?.revision ?? null, next: null },
        ],
        documents: [
          { taskId: 'api', path: 'task.md', text: null },
          { taskId: 'api', path: 'notes/a.md', text: null },
        ],
      });

      expect(await store.taskFiles(SPEC, 'api')).toEqual([]);
      expect(await store.read(SPEC)).toMatchObject({ manifests: [], folders: [], issues: [] });
    });

    it('stores and reads back a long history, and refuses a change that drops a part of it', async () => {
      const store = create();
      const next: SpecificationExecutionRecord = {
        ...record('solution'),
        run: {
          ...record('solution').run,
          attempts: Array.from({ length: 40 }, (_, index) =>
            endedAttempt(index + 1, index + 1, 'x'.repeat(FEEDBACK_MAX)),
          ),
        },
      };
      await store.apply(SPEC, { specification: { expected: null, next } });
      const stored = (await store.read(SPEC)).specification;
      expect(stored?.value).toEqual(next);

      await expect(
        store.apply(SPEC, {
          specification: {
            expected: stored?.revision ?? null,
            next: { ...next, run: { ...next.run, attempts: next.run.attempts.slice(0, 39) } },
          },
        }),
      ).rejects.toMatchObject({ code: 'WORKFLOW_STATE_CORRUPT' });
      expect((await store.read(SPEC)).specification?.value).toEqual(next);
    });

    it('keeps an agent profile text of a run once per content, beside its history', async () => {
      const store = await seeded();
      const profile = runProfileOf('# Writer\r\nAsk first.\r\n');
      const read = (taskId?: string) =>
        store.readRunProfile(SPEC, taskId === undefined ? {} : { taskId }, profile.sha256);
      expect(await read()).toBeUndefined();

      await store.apply(SPEC, { profiles: [profile, { ...profile, taskId: 'web' }] });
      // Another attempt with the same profile brings it again.
      await store.apply(SPEC, { profiles: [profile] });

      expect(await read()).toBe('# Writer\nAsk first.\n');
      expect(await read('web')).toBe('# Writer\nAsk first.\n');
      expect(await read('api')).toBeUndefined();
      // Nothing is decided with it: the runs read as before.
      expect((await store.read(SPEC)).specification?.value).toEqual(record('requirements'));
    });

    it('keeps the findings of a result, and creates the owner’s decisions beside the history (ADR 0040)', async () => {
      const store = create();
      const ended = endedAttempt(1);
      const next: SpecificationExecutionRecord = {
        ...record('solution'),
        run: {
          ...record('solution').run,
          attempts: [
            {
              ...ended,
              outcome: {
                kind: 'transition',
                transition: 'agreed',
                artifacts: [],
                hostData: {
                  kind: 'findings',
                  findings: [
                    {
                      id: 'F1',
                      change: 'raised',
                      place: 'overview.md#scope',
                      severity: 'minor',
                      text: 'Two readings.',
                    },
                    { id: 'F2', change: 'verified', text: 'Read it.' },
                  ],
                },
              },
            },
          ],
        },
      };
      await store.apply(SPEC, { specification: { expected: null, next } });
      const before = await store.read(SPEC);
      expect(before.specification?.value).toEqual(next);
      expect(before).not.toHaveProperty('findingDecisions');

      const decision: FindingDecision = {
        finding: 'F1',
        state: 'risk-accepted',
        reason: 'One reading is enough.',
        at: '2026-11-05T11:00:00.000Z',
        actor: { class: 'human', details: { actorId: 'owner', trust: 'local' } },
        after: 1,
      };
      const applied = await store.apply(SPEC, { findingDecisions: [decision] });
      expect(applied.operationId).toEqual(expect.any(String));
      expect(await store.read(SPEC)).toEqual({ ...before, findingDecisions: [decision] });
      await expect(
        store.apply(SPEC, { findingDecisions: [{ ...decision, state: 'rejected' }] }),
      ).rejects.toMatchObject({ code: 'WORKFLOW_STATE_CONFLICT' });
      await expect(
        store.apply(SPEC, { findingDecisions: [{ ...decision, finding: '../F2' }] }),
      ).rejects.toMatchObject({ code: 'WORKFLOW_STATE_CORRUPT' });
      expect((await store.read(SPEC)).findingDecisions).toEqual([decision]);
    });

    it('keeps a Task status with its last change, its origin and its context', async () => {
      const store = create();
      const held: TaskManifest = {
        ...manifest('api'),
        status: 'on-hold',
        statusChange: { source: 'escalation', at: '2026-11-05T10:00:00.000Z', reason: 'Unclear.' },
        holds: 2,
        origin: { kind: 'manual', actorId: 'local:owner' },
        context: [
          { kind: 'specification-document', id: 'overview', required: true },
          { kind: 'path', path: 'packages/**/*.ts', required: false, note: 'Code.' },
        ],
      };
      await store.apply(SPEC, creating([held, { ...manifest('web'), status: 'draft' }]));

      expect((await store.read(SPEC)).manifests.map((entry) => entry.value)).toEqual([
        held,
        { ...manifest('web'), status: 'draft' },
      ]);
    });

    it('creates a Task without a run and removes it with its folder as one change', async () => {
      const store = create();
      await store.apply(SPEC, creating([manifest('api'), manifest('web')], { runs: false }));
      const created = await store.read(SPEC);
      expect(created.runs).toEqual([]);
      expect(created.folders).toEqual(['api', 'web']);
      expect(created.issues).toEqual([]);

      // Removing only the index entry would leave an unregistered folder: refused.
      await expect(
        store.apply(SPEC, {
          index: { expected: created.index?.revision ?? null, next: { tasks: [{ id: 'web' }] } },
        }),
      ).rejects.toMatchObject({ code: 'WORKFLOW_STATE_CORRUPT' });

      await store.apply(SPEC, {
        index: { expected: created.index?.revision ?? null, next: { tasks: [{ id: 'web' }] } },
        manifests: [
          { taskId: 'api', expected: created.manifests[0]?.revision ?? null, next: null },
        ],
        documents: [{ taskId: 'api', path: 'task.md', text: null }],
      });
      const removed = await store.read(SPEC);
      expect(removed.manifests.map((entry) => entry.value.id)).toEqual(['web']);
      expect(removed.folders).toEqual(['web']);
      expect(removed.issues).toEqual([]);
    });

    it('refuses to create a Task document over a file the folder holds already', async () => {
      const store = await seeded();
      const before = await store.read(SPEC);

      await expect(
        store.apply(SPEC, { documents: [{ taskId: 'api', path: 'task.md', text: '# Again\n' }] }),
      ).rejects.toMatchObject({
        code: 'WORKFLOW_STATE_CORRUPT',
        message: expect.stringContaining('task.md') as unknown,
      });
      expect(await store.read(SPEC)).toEqual(before);
    });

    it('applies an empty change as nothing', async () => {
      const store = await seeded();
      const before = await store.read(SPEC);
      expect(await store.apply(SPEC, {})).toEqual({});
      expect(await store.read(SPEC)).toEqual(before);
    });

    it("returns each change's own commit operation id", async () => {
      const store = create();
      const first = await store.apply(SPEC, {
        specification: { expected: null, next: record('requirements') },
      });
      const snapshot = await store.read(SPEC);
      const second = await store.apply(SPEC, {
        specification: {
          expected: snapshot.specification?.revision ?? null,
          next: record('solution'),
        },
      });
      expect(first).toEqual({ operationId: expect.any(String) as unknown });
      expect(second).toEqual({ operationId: expect.any(String) as unknown });
      expect(second.operationId).not.toBe(first.operationId);
    });
  });

  describe(`${name}: agent notes`, () => {
    const first = agentNote('0b9a8c7d-6e5f-4a3b-9c2d-1e0f9a8b7c6d', '2026-12-09T10:00:00.000Z');
    const second = agentNote('1c0b9d8e-7f6a-4b5c-8d3e-2f1a0b9c8d7e', '2026-12-09T09:00:00.000Z');

    it('creates notes outside the snapshot and reads them back oldest first', async () => {
      const store = create();
      const before = await store.read(SPEC);
      const applied = await store.apply(SPEC, { notes: [first] });
      await store.apply(SPEC, { notes: [second] });

      expect(applied.operationId).toEqual(expect.any(String));
      expect(await store.readNotes(SPEC)).toEqual({ notes: [second, first], events: [] });
      expect(await store.readNotes(OTHER_SPEC)).toEqual({ notes: [], events: [] });
      expect(await store.read(SPEC)).toEqual(before);
    });

    it('creates the events of a note beside it, never rewrites one, and keeps them out of the snapshot', async () => {
      const store = create();
      await store.apply(SPEC, { notes: [first] });
      const before = await store.read(SPEC);
      const event = agentNoteEvent(
        '2d1c0e9f-8a7b-4c6d-9e4f-3a2b1c0d9e8f',
        first.id,
        '2026-12-10T08:00:00.000Z',
      );
      const applied = await store.apply(SPEC, { noteEvents: [event], operationId: event.id });

      expect(applied.operationId).toBe(event.id);
      expect(await store.readNotes(SPEC)).toEqual({ notes: [first], events: [event] });
      expect(await store.read(SPEC)).toEqual(before);
      await expect(
        store.apply(SPEC, {
          noteEvents: [{ ...event, change: { kind: 'reopen', reason: 'Changed.' } }],
        }),
      ).rejects.toMatchObject({ code: 'WORKFLOW_STATE_CONFLICT' });
      await expect(
        store.apply(SPEC, {
          noteEvents: [{ ...event, id: '3e2d1f0a-9b8c-4d7e-8f5a-4b3c2d1e0f9a', at: 'not a time' }],
        }),
      ).rejects.toMatchObject({ code: 'WORKFLOW_INPUT_INVALID' });
      expect((await store.readNotes(SPEC)).events).toEqual([event]);
    });

    it('reads every decision request when asked, a partial or inconsistent history included (#328 S2)', async () => {
      const store = create();
      const note = (id: string, minute: number) =>
        agentNote(id, `2026-12-10T08:${String(minute).padStart(2, '0')}:00.000Z`);
      const plain = note('0a000000-0000-4000-8000-000000000001', 1);
      const escalated = note('0a000000-0000-4000-8000-000000000002', 2);
      // A decision without its escalate, and a resolution naming a decision without either (a fork
      // or an older write): the history still makes each one a decision request.
      const decidedOnly = note('0a000000-0000-4000-8000-000000000003', 3);
      const carriedOnly = note('0a000000-0000-4000-8000-000000000004', 4);
      const at = '2026-12-10T09:00:00.000Z';
      const v2 = (event: AgentNoteEvent): AgentNoteEvent => ({ ...event, schemaVersion: 2 });
      const events = [
        agentNoteEvent('0b000000-0000-4000-8000-000000000001', plain.id, at),
        v2(
          agentNoteEvent('0b000000-0000-4000-8000-000000000002', escalated.id, at, {
            kind: 'escalate',
            reason: 'Keep SAML?',
          }),
        ),
        v2(
          agentNoteEvent('0b000000-0000-4000-8000-000000000003', decidedOnly.id, at, {
            kind: 'decide',
            instruction: 'Drop SAML.',
            route: { kind: 'in-place' },
          }),
        ),
        v2(
          agentNoteEvent('0b000000-0000-4000-8000-000000000004', carriedOnly.id, at, {
            kind: 'resolve',
            resolution: 'already-addressed',
            reason: 'Carried out.',
            decision: '0b000000-0000-4000-8000-0000000000ff',
          }),
        ),
      ];
      await store.apply(SPEC, { notes: [plain, escalated, decidedOnly, carriedOnly] });
      await store.apply(SPEC, { noteEvents: events });

      const requests = (files: Awaited<ReturnType<WorkflowStore['readNotes']>>) =>
        decisionEntriesOf(files, new Map()).map((entry) => entry.note.id);
      const narrow = await store.readNotes(SPEC, 'decision-requests');
      // One definition: the narrow read selects exactly the notes the fold calls decision requests.
      expect(requests(narrow)).toEqual(requests(await store.readNotes(SPEC)));
      expect(requests(narrow)).toEqual([escalated.id, decidedOnly.id, carriedOnly.id]);
      expect(narrow.events).toEqual(expect.arrayContaining(events.slice(1)));
    });

    it('never rewrites a note', async () => {
      const store = create();
      await store.apply(SPEC, { notes: [first] });

      await expect(
        store.apply(SPEC, { notes: [{ ...first, title: 'Changed' }] }),
      ).rejects.toMatchObject({ code: 'WORKFLOW_STATE_CONFLICT' });
      expect((await store.readNotes(SPEC)).notes).toEqual([first]);
    });
  });
}
