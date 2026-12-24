import type { AgentNoteEvent } from '@nevo/specflow-contracts/documents';
import { describe, expect, it } from 'vitest';

import type { AttemptRecord, WorkflowRun, WorkflowSubject } from '../state/model';
import { agentNote, agentNoteEvent } from '../state/store-contract.test-support';
import { foldAgentNote } from '../state/note-fold';
import { selectStepNotes, STEP_NOTES_BRIEF_LIMITS } from './step-notes';

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const at = (minute: number) => `2026-12-10T09:${String(minute).padStart(2, '0')}:00.000Z`;
const spec: WorkflowSubject = { kind: 'specification', specId: 'spec' };
const task: WorkflowSubject = { kind: 'task', specId: 'spec', taskId: 'api' };

/** A note about `taskId` (or the Specification), created at minute `n`. */
const noteOf = (n: number, taskId?: string) => ({
  ...agentNote(id(n), at(n)),
  ...(taskId !== undefined ? { target: { taskId } } : {}),
});

/** The Specification's Tasks with api ready to work on. */
const LIVE_API = new Map([['api', { status: 'ready' as const, title: 'API', finished: false }]]);

/** An agent attempt of this run: `step#attempt` at `sequence`, bound to `attempt-<step>-<n>`. */
const attempt = (step: string, n: number, sequence: number, ended = true): AttemptRecord => ({
  step,
  attempt: n,
  sequence,
  startedAt: at(sequence),
  hostData: { kind: 'agent-attempt', attemptId: `attempt-${step}-${n}`, workspaceId: 'w' },
  ...(ended
    ? {
        endedAt: at(sequence),
        outcome: { kind: 'transition', transition: 'done', artifacts: [] },
      }
    : {}),
});

const runOf = (...attempts: AttemptRecord[]): WorkflowRun => ({
  workflow: { id: 'wf', version: 1, revision: 'r' },
  position: { state: 'active', step: attempts.at(-1)!.step, attempt: attempts.at(-1)!.attempt },
  attempts,
  returns: [],
});

/** An event by the agent attempt `step#n` of the run (or the owner with `step` undefined). */
const by = (
  n: number,
  noteId: string,
  change: AgentNoteEvent['change'],
  source?: { step: string; attempt: number },
  previous: string | null = null,
): AgentNoteEvent => ({
  ...agentNoteEvent(id(100 + n), noteId, at(30 + n), change, previous),
  ...(source
    ? {
        author: {
          kind: 'attempt',
          step: source.step,
          stepTitle: `Step ${source.step}`,
          attempt: source.attempt,
          attemptId: `attempt-${source.step}-${source.attempt}`,
          sessionId: 'session',
        },
      }
    : {}),
});

const implemented = { kind: 'resolve', resolution: 'implemented', reason: 'Fixed.' } as const;

describe('selectStepNotes', () => {
  it('gives a Task step the open notes about its Task only, and nothing when none applies', () => {
    const entries = [noteOf(1, 'api'), noteOf(2, 'web'), noteOf(3)].map((note) =>
      foldAgentNote(note, []),
    );
    const run = runOf(attempt('implement', 1, 1, false));

    const notes = selectStepNotes({ entries, subject: task, run, step: 'implement', attempt: 1 });

    expect(notes?.open.map((entry) => entry.note.id)).toEqual([id(1)]);
    expect(notes).toMatchObject({ openTotal: 1, resolved: [], resolvedTotal: 0 });
    expect(
      selectStepNotes({
        entries: entries.slice(1),
        subject: task,
        run,
        step: 'implement',
        attempt: 1,
      }),
    ).toBeUndefined();
  });

  it('gives a Specification step the open notes about the whole Specification only', () => {
    const entries = [noteOf(1, 'api'), noteOf(2), noteOf(3, 'web'), noteOf(4)].map((note) =>
      foldAgentNote(note, []),
    );
    const notes = selectStepNotes({
      entries,
      subject: spec,
      run: runOf(attempt('breakdown', 1, 1, false)),
      step: 'breakdown',
      attempt: 1,
    });

    expect(notes?.open.map((entry) => [entry.note.id, entry.target])).toEqual([
      [id(2), {}],
      [id(4), {}],
    ]);
    expect(notes?.openTotal).toBe(2);
  });

  it('leaves out planned and postponed notes, and gives a shared note to each Task with a part left', () => {
    const tasks = new Map([
      ['api', { status: 'ready' as const, title: 'API', finished: false }],
      ['web', { status: 'ready' as const, title: 'Web', finished: false }],
    ]);
    const plan: AgentNoteEvent['change'] = {
      kind: 'plan',
      taskIds: ['web', 'api'],
      taskTitles: ['Web', 'API'],
    };
    const created = {
      kind: 'resolve',
      resolution: 'task-created',
      reason: 'Planned.',
      taskId: 'api',
    } as const;
    const entries = [
      foldAgentNote(noteOf(1), [by(1, id(1), plan)], tasks),
      foldAgentNote(noteOf(2), [by(2, id(2), { kind: 'postpone', until: 'later' })], tasks),
      foldAgentNote(noteOf(3), [by(3, id(3), created)], tasks),
    ];
    const run = runOf(attempt('build', 1, 1, false));
    const select = (subject: WorkflowSubject) =>
      selectStepNotes({ entries, subject, run, step: 'build', attempt: 1 });

    expect(select(spec)).toBeUndefined();
    const forApi = select(task);
    expect(forApi?.open).toMatchObject([
      { note: { id: id(1) }, target: { taskId: 'api' }, sharedWith: [{ taskId: 'web' }] },
    ]);
    expect(forApi?.origin?.notes.map((origin) => origin.note.id)).toEqual([id(3)]);
  });

  it('shows a review the notes its run resolved into a live Task as resolved', () => {
    const created = {
      kind: 'resolve',
      resolution: 'task-created',
      reason: 'Planned.',
      taskId: 'api',
    } as const;
    const notes = selectStepNotes({
      entries: [
        foldAgentNote(
          noteOf(1),
          [by(1, id(1), created, { step: 'breakdown', attempt: 1 })],
          LIVE_API,
        ),
      ],
      subject: spec,
      run: runOf(attempt('breakdown', 1, 1), attempt('breakdown-review', 1, 2, false)),
      step: 'breakdown-review',
      attempt: 1,
    });

    expect(notes).toMatchObject({
      openTotal: 0,
      resolved: [{ note: { id: id(1) }, status: 'done' }],
    });
  });

  it("shows a Specification review its run's resolutions whatever the note is about", () => {
    // The planner resolved a Specification note and a note about Task api with task-created.
    const planned = noteOf(1);
    const aboutTask = noteOf(2, 'api');
    const created = {
      kind: 'resolve',
      resolution: 'task-created',
      reason: 'Planned.',
      taskId: 'api',
    } as const;
    const entries = [
      foldAgentNote(planned, [by(1, planned.id, created, { step: 'breakdown', attempt: 1 })]),
      foldAgentNote(aboutTask, [by(2, aboutTask.id, created, { step: 'breakdown', attempt: 1 })]),
    ];
    const run = runOf(attempt('breakdown', 1, 1), attempt('breakdown-review', 1, 2, false));

    const notes = selectStepNotes({
      entries,
      subject: spec,
      run,
      step: 'breakdown-review',
      attempt: 1,
    });

    expect(notes?.open).toEqual([]);
    expect(notes?.resolved.map((entry) => [entry.note.id, entry.target])).toEqual([
      [id(2), { taskId: 'api' }],
      [id(1), {}],
    ]);
  });

  it('shows a Specification review how the planner settled notes: rejects and moves to a Task', () => {
    const moved = noteOf(1);
    const rejected = noteOf(2);
    const ownerMoved = noteOf(3);
    const planner = { step: 'breakdown', attempt: 1 };
    const toApi = {
      kind: 'retarget',
      targetTaskId: 'api',
      reason: 'The API Task owns it.',
    } as const;
    const entries = [
      foldAgentNote(moved, [by(1, moved.id, toApi, planner)], LIVE_API),
      foldAgentNote(
        rejected,
        [by(2, rejected.id, { kind: 'reject', reason: 'Out of scope.' }, planner)],
        LIVE_API,
      ),
      // The owner's move is not work under review.
      foldAgentNote(ownerMoved, [by(3, ownerMoved.id, toApi)], LIVE_API),
    ];
    const run = runOf(attempt('breakdown', 1, 1), attempt('breakdown-review', 1, 2, false));

    const notes = selectStepNotes({
      entries,
      subject: spec,
      run,
      step: 'breakdown-review',
      attempt: 1,
    });

    expect(notes?.open).toEqual([]);
    expect(
      notes?.resolved.map((entry) => [entry.note.id, entry.status, entry.decision?.change.kind]),
    ).toEqual([
      [id(2), 'rejected', 'reject'],
      [id(1), 'open', 'retarget'],
    ]);
    expect(notes?.resolved[1]?.target).toEqual({ taskId: 'api' });
  });

  it('says why an open note needs handling again: reopened, Task removed, conflict', () => {
    const reopened = noteOf(1, 'api');
    const removed = noteOf(2, 'api');
    const forked = noteOf(3, 'api');
    const entries = [
      foldAgentNote(reopened, [
        by(1, reopened.id, implemented),
        by(2, reopened.id, { kind: 'reopen', reason: 'The fix is not there.' }, undefined, id(101)),
      ]),
      foldAgentNote(
        removed,
        [
          by(3, removed.id, {
            kind: 'resolve',
            resolution: 'task-created',
            reason: 'Planned.',
            taskId: 'gone',
            taskTitle: 'Gone Task',
          }),
        ],
        // Its own Task api is still there, so it stays about api.
        LIVE_API,
      ),
      foldAgentNote(forked, [
        by(4, forked.id, implemented),
        by(5, forked.id, { kind: 'reject', reason: 'No.' }),
      ]),
    ];

    const notes = selectStepNotes({
      entries,
      subject: task,
      run: runOf(attempt('implement', 1, 1, false)),
      step: 'implement',
      attempt: 1,
    });

    expect(notes?.open.map((entry) => entry.openAgain)).toEqual([
      { kind: 'reopened', reason: 'The fix is not there.', by: 'owner' },
      { kind: 'task-removed', taskId: 'gone', taskTitle: 'Gone Task' },
      { kind: 'conflict' },
    ]);
  });

  it('gives a Specification step the open notes of a finished, cancelled or removed Task, with the Task they were about', () => {
    const finished = noteOf(1, 'api');
    const cancelled = noteOf(2, 'cli');
    const removed = noteOf(3, 'gone');
    const tasks = new Map([
      ['api', { status: 'ready' as const, title: 'API', finished: true }],
      ['cli', { status: 'cancelled' as const, title: 'CLI', finished: false }],
    ]);
    const entries = [finished, cancelled, removed].map((note) => foldAgentNote(note, [], tasks));

    const notes = selectStepNotes({
      entries,
      subject: spec,
      run: runOf(attempt('breakdown', 1, 1, false)),
      step: 'breakdown',
      attempt: 1,
    });

    expect(notes?.open.map((entry) => [entry.note.id, entry.target, entry.fallback])).toEqual([
      [id(1), {}, { reason: 'task-finished', taskId: 'api', taskTitle: 'API' }],
      [id(2), {}, { reason: 'task-cancelled', taskId: 'cli', taskTitle: 'CLI' }],
      [id(3), {}, { reason: 'task-removed', taskId: 'gone' }],
    ]);
    // The Task's own attempt (were it still running) no longer gets it as its work.
    expect(
      selectStepNotes({
        entries,
        subject: task,
        run: runOf(attempt('implement', 1, 1, false)),
        step: 'implement',
        attempt: 1,
      }),
    ).toBeUndefined();
  });

  it('gives a Task attempt the notes resolved by creating or updating its Task, as context, never as open work', () => {
    const created = noteOf(1);
    const updated = noteOf(2, 'web');
    const other = noteOf(3);
    const reopened = noteOf(4);
    const planned = (
      taskId: string,
      resolution: 'task-created' | 'task-updated' = 'task-created',
    ) => ({ kind: 'resolve', resolution, reason: `Covered by ${taskId}.`, taskId }) as const;
    const tasks = new Map([
      ['api', { status: 'ready' as const, title: 'API', finished: false }],
      ['web', { status: 'ready' as const, title: 'Web', finished: false }],
      ['old', { status: 'cancelled' as const, title: 'Old', finished: false }],
    ]);
    const entries = [
      foldAgentNote(
        created,
        [by(1, created.id, planned('api'), { step: 'breakdown', attempt: 1 })],
        tasks,
      ),
      foldAgentNote(updated, [by(2, updated.id, planned('api', 'task-updated'))], tasks),
      foldAgentNote(other, [by(3, other.id, planned('web'))], tasks),
      // Resolved with a Task that was cancelled since: open again, so not why api exists.
      foldAgentNote(reopened, [by(4, reopened.id, planned('old'))], tasks),
    ];

    const notes = selectStepNotes({
      entries,
      subject: task,
      run: runOf(attempt('implement', 1, 1, false)),
      step: 'implement',
      attempt: 1,
    });

    expect(notes?.open).toEqual([]);
    expect(notes?.openTotal).toBe(0);
    expect(notes?.origin).toEqual({
      total: 2,
      notes: [
        {
          note: created,
          resolution: 'task-created',
          reason: 'Covered by api.',
          by: { kind: 'attempt', step: 'breakdown', stepTitle: 'Step breakdown', attempt: 1 },
        },
        {
          note: updated,
          resolution: 'task-updated',
          reason: 'Covered by api.',
          by: { kind: 'owner' },
        },
      ],
    });
    // A Specification step has no origin group.
    expect(
      selectStepNotes({
        entries,
        subject: spec,
        run: runOf(attempt('breakdown', 1, 1, false)),
        step: 'breakdown',
        attempt: 1,
      })?.origin,
    ).toBeUndefined();
  });

  it('keeps the first origin notes and counts the rest', () => {
    const tasks = new Map([['api', { status: 'ready' as const, title: 'API', finished: false }]]);
    const entries = Array.from({ length: STEP_NOTES_BRIEF_LIMITS.origin + 2 }, (_, index) => {
      const note = noteOf(index + 1);

      return foldAgentNote(
        note,
        [
          by(index + 1, note.id, {
            kind: 'resolve',
            resolution: 'task-created',
            reason: 'Planned.',
            taskId: 'api',
          }),
        ],
        tasks,
      );
    });

    const origin = selectStepNotes({
      entries,
      subject: task,
      run: runOf(attempt('implement', 1, 1, false)),
      step: 'implement',
      attempt: 1,
    })?.origin;

    expect(origin?.total).toBe(STEP_NOTES_BRIEF_LIMITS.origin + 2);
    expect(origin?.notes.map((entry) => entry.note.id)).toEqual(
      entries.slice(0, STEP_NOTES_BRIEF_LIMITS.origin).map((entry) => entry.note.id),
    );
  });

  it('shows a review the resolutions of every earlier attempt of the run, also after a review round', () => {
    const first = noteOf(1, 'api');
    const second = noteOf(2, 'api');
    const owners = noteOf(3, 'api');
    const entries = [
      foldAgentNote(first, [by(1, first.id, implemented, { step: 'implement', attempt: 1 })]),
      foldAgentNote(second, [
        by(
          2,
          second.id,
          { kind: 'reject', reason: 'Out of scope.' },
          { step: 'implement', attempt: 2 },
        ),
      ]),
      // The owner's resolution is not work under review.
      foldAgentNote(owners, [by(3, owners.id, implemented)]),
    ];
    // implement 1, review 1 (changes requested), implement 2, review 2 (current).
    const run = runOf(
      attempt('implement', 1, 1),
      attempt('review', 1, 2),
      attempt('implement', 2, 3),
      attempt('review', 2, 4, false),
    );

    const notes = selectStepNotes({ entries, subject: task, run, step: 'review', attempt: 2 });

    expect(notes?.open).toEqual([]);
    // Newest decided first.
    expect(notes?.resolved.map((entry) => [entry.note.id, entry.status, entry.decision])).toEqual([
      [
        id(2),
        'rejected',
        {
          change: { kind: 'reject', reason: 'Out of scope.' },
          step: 'implement',
          stepTitle: 'Step implement',
          attempt: 2,
        },
      ],
      [
        id(1),
        'done',
        { change: implemented, step: 'implement', stepTitle: 'Step implement', attempt: 1 },
      ],
    ]);
  });

  it('marks a resolution whose attempt ended without its commit, and keeps it', () => {
    const taken = noteOf(1, 'api');
    const entries = [
      foldAgentNote(taken, [by(1, taken.id, implemented, { step: 'implement', attempt: 1 })]),
    ];
    const run = runOf(
      {
        ...attempt('implement', 1, 1),
        outcome: { kind: 'taken-over' },
      },
      attempt('review', 1, 2, false),
    );

    const notes = selectStepNotes({ entries, subject: task, run, step: 'review', attempt: 1 });

    expect(notes?.resolved[0]?.decision?.endedWithoutCommit).toBe('taken-over');
  });

  it("leaves out the current attempt's own resolutions and those of other runs", () => {
    const own = noteOf(1, 'api');
    const other = noteOf(2, 'api');
    const entries = [
      foldAgentNote(own, [by(1, own.id, implemented, { step: 'implement', attempt: 1 })]),
      foldAgentNote(other, [by(2, other.id, implemented, { step: 'breakdown', attempt: 1 })]),
    ];

    expect(
      selectStepNotes({
        entries,
        subject: task,
        run: runOf(attempt('implement', 1, 1, false)),
        step: 'implement',
        attempt: 1,
      }),
    ).toBeUndefined();
  });

  it('keeps the first entries of a group and counts all of them', () => {
    const count = STEP_NOTES_BRIEF_LIMITS.open + 5;
    const entries = Array.from({ length: count }, (_, index) =>
      foldAgentNote(noteOf(index + 1), []),
    );
    const notes = selectStepNotes({
      entries,
      subject: spec,
      run: runOf(attempt('breakdown', 1, 1, false)),
      step: 'breakdown',
      attempt: 1,
    });

    expect(notes?.open).toHaveLength(STEP_NOTES_BRIEF_LIMITS.open);
    expect(notes?.open[0]?.note.id).toBe(id(1));
    expect(notes?.openTotal).toBe(count);
  });

  it('keeps the newest resolutions past the cap and names the older ones it leaves out', () => {
    const count = STEP_NOTES_BRIEF_LIMITS.resolved + 2;
    // Implement attempt n (sequence n) resolved note n; the review is the current attempt.
    const entries = Array.from({ length: count }, (_, index) => {
      const note = noteOf(index + 1, 'api');

      return foldAgentNote(note, [
        by(index + 1, note.id, implemented, { step: 'implement', attempt: index + 1 }),
      ]);
    });
    const run = runOf(
      ...Array.from({ length: count }, (_, index) => attempt('implement', index + 1, index + 1)),
      attempt('review', 1, count + 1, false),
    );

    const notes = selectStepNotes({ entries, subject: task, run, step: 'review', attempt: 1 });

    expect(notes?.resolved).toHaveLength(STEP_NOTES_BRIEF_LIMITS.resolved);
    expect(notes?.resolved[0]?.note.id).toBe(id(count));
    expect(notes?.resolvedTotal).toBe(count);
    expect(notes?.resolvedOmitted).toEqual([id(2), id(1)]);
  });
});
