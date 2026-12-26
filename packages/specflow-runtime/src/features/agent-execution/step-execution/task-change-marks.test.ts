import type { AgentAttemptJournal } from '@nevo/specflow-engine';
import { describe, expect, it } from 'vitest';

import { syncTaskChangeMarks } from './task-change-marks';

const asking = (specId: string) =>
  ({
    subject: { kind: 'task', specId, taskId: 'api' },
    taskChanges: [{ state: 'open' }],
  }) as unknown as AgentAttemptJournal;

async function sync(options: {
  marked: { sessionId: string; specId?: string }[];
  waits: Record<string, string[] | Error>;
}) {
  const announced: [string, boolean][] = [];
  const unreadable: string[] = [];
  await syncTaskChangeMarks({
    marked: () => Promise.resolve(options.marked),
    openJournals: () => Promise.resolve(Object.keys(options.waits).map(asking)),
    waitsOf: (specId) => {
      const waits = options.waits[specId]!;

      return waits instanceof Error
        ? Promise.reject(waits)
        : Promise.resolve(new Map(waits.map((sessionId) => [sessionId, 'p'])));
    },
    announce: (sessionId, waits) => {
      announced.push([sessionId, waits]);

      return Promise.resolve();
    },
    unreadable: (specId) => unreadable.push(specId),
  });

  return { announced, unreadable };
}

describe('the marks of Sessions that wait for an answer, at startup', () => {
  it('sets a missing mark, removes a stale one and leaves a right one', async () => {
    expect(
      await sync({
        marked: [
          { sessionId: 'stale', specId: 'S1' },
          { sessionId: 'right', specId: 'S1' },
        ],
        waits: { S1: ['right', 'missing'] },
      }),
    ).toEqual({
      announced: [
        ['stale', false],
        ['missing', true],
      ],
      unreadable: [],
    });
  });

  it('leaves the marks of a Specification it cannot read, and checks the others', async () => {
    expect(
      await sync({
        marked: [
          { sessionId: 'unknown', specId: 'S1' },
          { sessionId: 'stale', specId: 'S2' },
        ],
        waits: { S1: new Error('unreadable'), S2: ['missing'] },
      }),
    ).toEqual({
      announced: [
        ['stale', false],
        ['missing', true],
      ],
      unreadable: ['S1'],
    });
  });
});
