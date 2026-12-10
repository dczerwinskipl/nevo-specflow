import type { AgentNoteEvent } from '@nevo/specflow-contracts/documents';
import { describe, expect, it } from 'vitest';

import type { AttemptRecord, WorkflowRun, WorkflowSubject } from '../state/model';
import { agentNote, agentNoteEvent } from '../state/store-contract.test-support';
import { foldAgentNote } from './state';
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
        new Map(),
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
