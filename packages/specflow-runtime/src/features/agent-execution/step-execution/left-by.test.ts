import type { AgentAttemptJournal } from '@nevo/specflow-engine';
import { describe, expect, it } from 'vitest';

import { workLeftBy, type CurrentDirtyPath } from './left-by';

/** A journal with only what the attribution reads. */
function journal(
  attemptId: string,
  extra: {
    readonly taskId?: string;
    readonly workspaceId?: string;
    /** The paths its last settled Turn left, with their hashes then. */
    readonly left?: Readonly<Record<string, string>>;
    readonly recordedAt?: string;
    readonly truncated?: true;
    readonly ended?: boolean;
    readonly takenOver?: boolean;
    readonly proposal?: 'pending' | 'refused' | 'finalized';
  } = {},
): AgentAttemptJournal {
  const {
    taskId = 'task-1',
    workspaceId = 'ws-1',
    left = { 'src/a.ts': 'h-a', 'src/b.ts': 'h-b' },
    recordedAt = '2026-12-02T09:00:00.000Z',
    ended = true,
  } = extra;

  return {
    operationId: attemptId,
    subject: { kind: 'task', specId: 'spec-1', taskId },
    workspaceId,
    actor: { details: { sessionId: 'session-' + attemptId } },
    turns: [{ finalizedAt: ended ? recordedAt : undefined }],
    dirtySet: {
      invocationId: 'inv',
      recordedAt,
      paths: Object.entries(left).map(([path, sha256]) => ({ path, sha256 })),
      ...(extra.truncated ? { truncated: true } : {}),
    },
    ...(extra.takenOver ? { takeOver: {} } : {}),
    ...(extra.proposal ? { proposal: { state: extra.proposal } } : {}),
  } as unknown as AgentAttemptJournal;
}

const sources = (journals: readonly AgentAttemptJournal[]) => ({
  journal: (attemptId: string) =>
    Promise.resolve(journals.find((candidate) => candidate.operationId === attemptId)),
  title: (subject: { kind: string; taskId?: string }) =>
    Promise.resolve(subject.taskId === 'task-2' ? 'Audit log' : 'Sign-in'),
});
const dirty = { paths: ['src/a.ts', 'src/b.ts'], count: 2 };
/** The checkout now: the bytes the default journal recorded. */
const now: readonly CurrentDirtyPath[] = [
  { path: 'src/a.ts', sha256: 'h-a' },
  { path: 'src/b.ts', sha256: 'h-b' },
];

describe('the ended agent attempt whose work a dirty checkout is', () => {
  it('names a taken-over attempt whose dirty set holds every path with its bytes now', async () => {
    await expect(
      workLeftBy(dirty, now, 'ws-1', ['a1'], sources([journal('a1', { takenOver: true })])),
    ).resolves.toEqual({
      ended: 'taken-over',
      subject: { specId: 'spec-1', taskId: 'task-1', title: 'Sign-in' },
      sessionId: 'session-a1',
    });
  });

  it('names an open attempt whose last Turn ended without a result as stopped', async () => {
    await expect(
      workLeftBy(dirty, now, 'ws-1', ['a1'], sources([journal('a1')])),
    ).resolves.toMatchObject({ ended: 'stopped' });
  });

  it('names the attempt that left the bytes there now, not an earlier one with the same paths', async () => {
    // Task 1's agent left the files, the owner committed them, then Task 2's agent edited them and
    // stopped: the files are Task 2's work.
    const first = journal('a1', { recordedAt: '2026-12-02T09:00:00.000Z', takenOver: true });
    const second = journal('a2', {
      taskId: 'task-2',
      left: { 'src/a.ts': 'h-a2', 'src/b.ts': 'h-b2' },
      recordedAt: '2026-12-02T10:00:00.000Z',
    });
    const edited = [
      { path: 'src/a.ts', sha256: 'h-a2' },
      { path: 'src/b.ts', sha256: 'h-b2' },
    ];

    await expect(
      workLeftBy(dirty, edited, 'ws-1', ['a1', 'a2'], sources([first, second])),
    ).resolves.toMatchObject({ ended: 'stopped', subject: { taskId: 'task-2' } });
  });

  it('prefers the attempt recorded last when several left the same bytes', async () => {
    const older = journal('a1', { recordedAt: '2026-12-02T09:00:00.000Z', takenOver: true });
    const newer = journal('a2', { taskId: 'task-2', recordedAt: '2026-12-02T10:00:00.000Z' });

    await expect(
      workLeftBy(dirty, now, 'ws-1', ['a1', 'a2'], sources([older, newer])),
    ).resolves.toMatchObject({ subject: { taskId: 'task-2' } });
  });

  it('attributes nothing once the owner changed a file after taking the step over', async () => {
    const changed = [
      { path: 'src/a.ts', sha256: 'h-a' },
      { path: 'src/b.ts', sha256: 'owner' },
    ];

    await expect(
      workLeftBy(dirty, changed, 'ws-1', ['a1'], sources([journal('a1', { takenOver: true })])),
    ).resolves.toBeUndefined();
  });

  it.each([
    ['a path it did not leave', { left: { 'src/a.ts': 'h-a' } }, dirty],
    ['another checkout', { workspaceId: 'ws-2' }, dirty],
    ['a cut dirty set', { truncated: true as const }, dirty],
    ['a Turn still running', { ended: false }, dirty],
    ['a proposed result', { proposal: 'pending' as const }, dirty],
    ['a refused result', { proposal: 'refused' as const }, dirty],
    ['a finished attempt', { proposal: 'finalized' as const }, dirty],
    ['paths not all named', {}, { paths: ['src/a.ts'], count: 2 }],
  ])('attributes nothing for %s', async (_name, extra, given) => {
    await expect(
      workLeftBy(given, now, 'ws-1', ['a1'], sources([journal('a1', extra)])),
    ).resolves.toBeUndefined();
  });
});
