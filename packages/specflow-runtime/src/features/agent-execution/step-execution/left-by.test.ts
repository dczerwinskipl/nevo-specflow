import type { AgentAttemptJournal } from '@nevo/specflow-engine';
import { describe, expect, it } from 'vitest';

import { workLeftBy } from './left-by';

/** A journal with only what the attribution reads. */
function journal(
  attemptId: string,
  extra: {
    readonly workspaceId?: string;
    readonly paths?: readonly string[];
    readonly truncated?: true;
    readonly ended?: boolean;
    readonly takenOver?: boolean;
    readonly finalized?: boolean;
  } = {},
): AgentAttemptJournal {
  const { workspaceId = 'ws-1', paths = ['src/a.ts', 'src/b.ts'], ended = true } = extra;

  return {
    operationId: attemptId,
    subject: { kind: 'task', specId: 'spec-1', taskId: 'task-1' },
    workspaceId,
    actor: { details: { sessionId: 'session-' + attemptId } },
    turns: [{ finalizedAt: ended ? '2026-12-02T09:00:00.000Z' : undefined }],
    dirtySet: {
      invocationId: 'inv',
      recordedAt: '2026-12-02T09:00:00.000Z',
      paths: paths.map((path) => ({ path })),
      ...(extra.truncated ? { truncated: true } : {}),
    },
    ...(extra.takenOver ? { takeOver: {} } : {}),
    ...(extra.finalized ? { proposal: { state: 'finalized' } } : {}),
  } as unknown as AgentAttemptJournal;
}

const sources = (journals: readonly AgentAttemptJournal[]) => ({
  journal: (attemptId: string) =>
    Promise.resolve(journals.find((candidate) => candidate.operationId === attemptId)),
  title: () => Promise.resolve('Sign-in'),
});
const dirty = { paths: ['src/a.ts', 'src/b.ts'], count: 2 };

describe('the ended agent attempt whose work a dirty checkout is', () => {
  it('names a taken-over attempt whose dirty set holds every path', async () => {
    await expect(
      workLeftBy(dirty, 'ws-1', ['a1'], sources([journal('a1', { takenOver: true })])),
    ).resolves.toEqual({
      ended: 'taken-over',
      subject: { specId: 'spec-1', taskId: 'task-1', title: 'Sign-in' },
      sessionId: 'session-a1',
    });
  });

  it('names an open attempt whose last Turn ended as stopped', async () => {
    await expect(
      workLeftBy(dirty, 'ws-1', ['a1'], sources([journal('a1')])),
    ).resolves.toMatchObject({ ended: 'stopped' });
  });

  it.each([
    ['a path it did not leave', { paths: ['src/a.ts'] }, dirty],
    ['another checkout', { workspaceId: 'ws-2' }, dirty],
    ['a cut dirty set', { truncated: true as const }, dirty],
    ['a Turn still running', { ended: false }, dirty],
    ['a finished attempt', { finalized: true }, dirty],
    ['paths not all named', {}, { paths: ['src/a.ts'], count: 2 }],
  ])('attributes nothing for %s', async (_name, extra, given) => {
    await expect(
      workLeftBy(given, 'ws-1', ['a1'], sources([journal('a1', extra)])),
    ).resolves.toBeUndefined();
  });
});
