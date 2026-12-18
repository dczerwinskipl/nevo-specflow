import { describe, expect, it, vi } from 'vitest';

import type { AgentAttemptJournal } from '../journal/model';
import { readAttemptCommits } from './attempt-commits';

const SHA = 'a'.repeat(40);

/** Only what the read looks at: the subject and the attempt commit post action. */
const journal = (specId: string, commit: object | undefined) =>
  ({
    subject: { specId },
    postActions: commit ? [{ kind: 'attempt-commit', ...commit }] : [],
  }) as unknown as AgentAttemptJournal;

const committed = (extra: object = {}) => ({
  state: 'done',
  outcomes: [{ commit: { sha: SHA } }],
  ...extra,
});

describe('readAttemptCommits', () => {
  it("returns only the Specification's committed attempts, with their work in progress", async () => {
    const journals: Record<string, AgentAttemptJournal> = {
      done: journal('spec-1', committed()),
      suspended: journal('spec-1', committed({ suspended: { work: 'commit', by: 'owner' } })),
      // Only SpecFlow's records were committed: not the agent's work in progress.
      recordsOnly: journal('spec-1', committed({ interrupted: { by: 'owner' } })),
      pending: journal('spec-1', { state: 'pending' }),
      none: journal('spec-1', undefined),
      other: journal('spec-2', committed()),
    };
    const read = vi.fn((id: string) =>
      id === 'broken' ? Promise.reject(new Error('unreadable')) : Promise.resolve(journals[id]),
    );

    const commits = await readAttemptCommits({ journal: { read } as never }, 'spec-1', [
      ...Object.keys(journals),
      'missing',
      'broken',
      'done',
    ]);

    expect(Object.fromEntries(commits)).toEqual({
      done: { sha: SHA },
      suspended: { sha: SHA, workInProgress: true },
      recordsOnly: { sha: SHA },
    });
    // Each attempt is read once, a repeated id included.
    expect(read).toHaveBeenCalledTimes(Object.keys(journals).length + 2);
  });
});
