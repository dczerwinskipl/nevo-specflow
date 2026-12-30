import { expect, it } from 'vitest';

import { GitCapabilityError } from '../../git/errors';
import { DocumentError } from '../document-rules/errors';
import { CloseOperationError } from '../lifecycle';
import { notIntegrated } from '../lifecycle/admission/refusals';
import { describeCloseRefusal } from './refusal';

const ROOT = 'C:\\work\\repo';

it('gives a diagnostic error a message for the person and keeps its text as the detail', () => {
  const failed = new GitCapabilityError('GIT_OPERATION_FAILED', 'Git failed in ' + ROOT);
  expect(describeCloseRefusal(failed)).toEqual({
    code: 'GIT_OPERATION_FAILED',
    reason: 'git-unavailable',
    message: 'A Git command failed.',
    detail: failed.message,
  });

  const changed = describeCloseRefusal(new CloseOperationError('CLOSE_CONFLICT', 'CAS in ' + ROOT));
  expect(changed).toMatchObject({ reason: 'changed-meanwhile' });
  expect(changed?.message).not.toContain(ROOT);
});

it('keeps a message written for the person, with the facts of the refusal', () => {
  const repository = [{ kind: 'merge-conflict', paths: ['a.ts'], count: 1 }] as const;
  const message = 'Conflicts with main. Update the branch.';

  expect(
    describeCloseRefusal(new CloseOperationError('CLOSE_PREFLIGHT', message, { repository })),
  ).toEqual({ code: 'CLOSE_PREFLIGHT', reason: 'repository', message, repository });
});

it('names the one thing to do before a Close through a change request', () => {
  const error = notIntegrated({ reason: 'no-remote', branch: 'main' });

  expect(describeCloseRefusal(error)).toEqual({
    code: 'CLOSE_PREFLIGHT',
    reason: 'repository',
    message: 'The project has no remote SpecFlow can use.',
    notIntegrated: { reason: 'no-remote', branch: 'main' },
  });
});

it.each([
  ['branch-update', 'held-by-operation', 'The branch is being updated.'],
  ['close', 'held-by-operation', 'Another Close uses this checkout or branch.'],
  ['external', 'agent-working', 'An agent is still working.'],
] as const)('names the operation that holds the checkout: %s', (kind, reason, message) => {
  const operationId = '3f0e6a52-0000-4000-8000-000000000000';
  const heldBy =
    kind === 'external'
      ? ({ kind, operationId, ownerId: 'session', phase: 'admitted' } as const)
      : ({ kind, operationId } as const);
  const refusal = describeCloseRefusal(
    new CloseOperationError('CLOSE_CONFLICT', 'claimed', { heldBy }),
  );

  expect(refusal).toMatchObject({ reason, heldBy: { kind, operationId } });
  expect(refusal?.message).toContain(message);
  expect(refusal?.heldBy).not.toHaveProperty('ownerId');
  expect(refusal?.blockers).toEqual(
    kind === 'external'
      ? [{ kind: 'session-turn-running', subjectIds: ['session'], message: refusal?.message }]
      : undefined,
  );
});

it('tells agents at work from unfinished work of the workflow', () => {
  const agent = { kind: 'session-turn-running', subjectIds: ['s'], message: '' };
  const draft = { kind: 'draft-tasks', subjectIds: ['1'], message: '' };
  const blocked = (blockers: (typeof agent)[]) =>
    describeCloseRefusal(new CloseOperationError('CLOSE_BLOCKED', 'blocked', { blockers }))?.reason;

  expect([blocked([agent]), blocked([draft, agent])]).toEqual(['agent-working', 'workflow']);
});

it('describes document commits, and nothing that is a defect', () => {
  expect(
    describeCloseRefusal(
      new DocumentError('DOCUMENT_COMMITS_PENDING', 'flush them', { cause: 'commit-pending' }),
    ),
  ).toMatchObject({
    reason: 'documents-pending',
    message: expect.stringContaining('Try again') as string,
  });
  expect(describeCloseRefusal(new Error('defect'))).toBeUndefined();
});
