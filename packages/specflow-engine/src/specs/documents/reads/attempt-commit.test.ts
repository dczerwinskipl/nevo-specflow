import { describe, expect, it } from 'vitest';

import type {
  AttemptCommitHolds,
  AttemptCommitPathHold,
  SpecificationAttemptCommitWait,
} from '../../uncommitted/attempts';
import { treeAttemptCommitOf } from './attempt-commit';

const DIRECTORY = 'specs/active/sso';

const holdsOf = (hold: AttemptCommitPathHold): AttemptCommitHolds => ({
  readable: true,
  holds: [hold],
  executions: new Set(),
});

function holdOf(
  wait: Pick<SpecificationAttemptCommitWait, 'reason'> & Partial<SpecificationAttemptCommitWait>,
): AttemptCommitPathHold {
  const paths = [`${DIRECTORY}/overview.md`];

  return {
    wait: {
      attemptId: '2a1d7b63-7b54-4d66-8e4f-2c8b6e3a9d02',
      subject: { specId: 'sso' },
      step: 'requirements',
      attempt: 1,
      stepTitle: 'Requirements',
      ...wait,
    },
    invocations: new Set(),
    ledger: paths,
    declared: [],
    paths,
  };
}

describe('the attempt commit a document tree reports', () => {
  it('names the waiting post action of the hold, so a discard reads as one', () => {
    const tree = treeAttemptCommitOf(
      holdsOf(
        holdOf({
          reason: 'attempt-commit-failed',
          code: 'COMMIT_BLOCKED',
          action: 'work-snapshot',
        }),
      ),
      DIRECTORY,
    );

    expect(tree).toMatchObject({
      kind: 'held',
      paths: ['overview.md'],
      hold: { reason: 'attempt-commit-failed', action: 'work-snapshot', count: 1 },
    });
  });

  it('leaves the action out when the hold names none (a held suspension)', () => {
    const tree = treeAttemptCommitOf(holdsOf(holdOf({ reason: 'held-suspension' })), DIRECTORY);

    expect(tree?.kind === 'held' ? 'action' in tree.hold : undefined).toBe(false);
  });
});
