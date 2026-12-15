import { describe, expect, it } from 'vitest';
import {
  commitCommands,
  failedCommitsByBatch,
  failedCommitsOf,
  sharedOperations,
} from './failedCommits';
import {
  OPERATION,
  SPEC,
  UNMARKED,
  failedOperations,
  failedStatus,
  failedTree,
  operationRow,
  recoveryStatus,
} from './failedCommits.stories-support';

describe('failedCommitsOf', () => {
  it('takes the operations from the list and their documents from the tree, in path order', () => {
    expect(failedCommitsOf(SPEC, failedOperations().items, failedTree())).toEqual([
      {
        operationId: OPERATION,
        recoveryRequired: false,
        reason: 'branch-changed',
        documents: [
          { id: 'decisions', path: 'notes/decisions.md' },
          { id: 'requirements', path: 'requirements.md' },
        ],
      },
    ]);
  });

  it('lists an operation the tree marks nothing for, last, and only this Specification’s', () => {
    const rows = [
      operationRow(UNMARKED, { status: 'recovery-required', action: 'delete' }),
      operationRow('other', { subject: { specId: 'passkeys-spike' } }),
      operationRow('manual', { kind: 'manual-commit', status: 'recovery-required' }),
      operationRow('waiting', { status: 'in-progress' }),
    ];
    expect(
      failedCommitsOf(SPEC, failedOperations(false, rows).items, failedTree()).map((commit) => [
        commit.operationId,
        commit.recoveryRequired,
        commit.documents.length,
      ]),
    ).toEqual([
      [OPERATION, false, 2],
      [UNMARKED, true, 0],
    ]);
  });

  it('joins an operation the batch of an earlier entry names', () => {
    const one = {
      operationId: 'a',
      recoveryRequired: false,
      documents: [{ id: 'x', path: 'x.md' }],
    };
    const two = {
      operationId: 'b',
      recoveryRequired: true,
      documents: [{ id: 'y', path: 'y.md' }],
    };
    expect(failedCommitsByBatch([one, two], (id) => (id === 'a' ? ['a', 'b'] : undefined))).toEqual(
      [{ ...one, recoveryRequired: true, documents: [...one.documents, ...two.documents] }],
    );
    expect(failedCommitsByBatch([one, two], () => undefined)).toEqual([one, two]);
  });
});

describe('commitCommands', () => {
  it('leads a failed commit with Retry and keeps Abandon in the menu', () => {
    const { primary, menu } = commitCommands(failedStatus());
    expect(primary?.id).toBe('retry');
    expect(menu.map((entry) => entry.id)).toEqual(['abandon']);
  });

  it('never leads with Abandon, even when it is the only action', () => {
    const { primary, menu } = commitCommands(
      failedStatus({
        actions: {
          retry: { available: false },
          abandon: { available: true },
          recover: { available: false },
        },
      }),
    );
    expect(primary).toBeUndefined();
    // Retry is unavailable without a reason: it is left out, not a disabled item that says nothing.
    expect(menu.map((entry) => [entry.id, entry.available])).toEqual([['abandon', true]]);
  });

  it('offers nothing for an interrupted write and says the operator takes it over', () => {
    const takeover = { available: false, reason: 'operator-takeover' } as const;
    expect(
      commitCommands(
        recoveryStatus({
          actions: {
            retry: { available: false },
            abandon: { available: false },
            recover: takeover,
          },
        }),
      ),
    ).toEqual({ menu: [], operatorTakeover: true });
  });

  it('resolves a commit that needs recovery through recover only', () => {
    const { primary, menu } = commitCommands(recoveryStatus());
    expect(primary).toMatchObject({ id: 'resume', recoverMode: 'resume' });
    expect(menu.map((entry) => entry.recoverMode)).toEqual(['adopt', 'abandon']);
  });

  it('lists the commands without a primary when only the permission refuses them', () => {
    const no = { available: false, reason: 'not-permitted' } as const;
    const { primary, menu } = commitCommands(
      recoveryStatus({
        actions: { retry: { available: false }, abandon: { available: false }, recover: no },
      }),
    );
    expect(primary).toBeUndefined();
    expect(menu.every((entry) => !entry.available && entry.reason === 'not-permitted')).toBe(true);
  });

  it('has nothing to offer for an operation that moved on or is not read yet', () => {
    const none = { available: false };
    expect(commitCommands(undefined)).toEqual({ menu: [] });
    expect(
      commitCommands(failedStatus({ actions: { retry: none, abandon: none, recover: none } })),
    ).toEqual({ menu: [] });
  });
});

describe('sharedOperations', () => {
  it('counts the other operations of the batch an abandon ends', () => {
    expect(sharedOperations(failedStatus({ batchMembers: [OPERATION, 'b', 'c'] }))).toBe(2);
    expect(sharedOperations(failedStatus({ commit: { state: 'failed', coalescedWith: 1 } }))).toBe(
      1,
    );
    expect(sharedOperations(failedStatus())).toBe(0);
  });
});
