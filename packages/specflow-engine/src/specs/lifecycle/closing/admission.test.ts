import { describe, expect, it } from 'vitest';

import type { BranchRemoteState } from '../../branch-remote';
import { isFullRef } from '../../../version-control/git/refs';
import { notIntegrated } from '../admission/refusals';
import { archiveBranch, whyNotIntegrated } from './admission';

type Facts = Parameters<typeof whyNotIntegrated>[0];

const changes = {
  state: 'changes' as const,
  base: 'b'.repeat(40),
  paths: ['specs/README.md'],
  total: 1,
};
const unknown = { state: 'unknown' } as const;
const isProtected = { kind: 'branch-protected', summary: 'It is protected.', remedy: 'Push it.' };

const published = (
  state: 'unpublished' | 'in-sync' | 'to-push' | 'to-pull' | 'diverged',
  code = 0,
  {
    records = 0,
    missing,
    blockers = [],
  }: { records?: number; missing?: number; blockers?: readonly object[] } = {},
): BranchRemoteState => ({
  remote: { name: 'origin' },
  blockers: blockers as Extract<BranchRemoteState, { readonly blockers: unknown }>['blockers'],
  branch: {
    name: 'feature',
    head: 'a'.repeat(40),
    state,
    outgoing: { code, records },
    ...(missing === undefined ? {} : { missing: { code: missing, records } }),
    incoming: { total: 0 },
  },
});
const open = { number: 80, url: 'https://host.example/shop/pull/80' };

describe('the one thing to do before a Close through a change request', () => {
  it.each<[string, Partial<Facts>, string, object?]>([
    ['merge the open one', { open }, 'request-open'],
    [
      'merge it also when only records are newer',
      { open, published: published('to-push', 0, { records: 2 }) },
      'request-open',
    ],
    ['merge it although nobody can compare', { open, integration: unknown }, 'request-open'],
    ['push code it does not have', { open, published: published('to-push', 1) }, 'push-first'],
    [
      'push also what only another branch of the remote has',
      { open, published: published('to-push', 0, { missing: 2 }) },
      'push-first',
    ],
    [
      'merge it with what only the remote has',
      { open, published: published('to-pull') },
      'request-open',
    ],
    ['pull before the push', { open, published: published('diverged', 1) }, 'pull-first'],
    ['never guess', { integration: unknown }, 'unknown'],
    ['create one', {}, 'request-missing'],
    ['wait for the agent', { next: 'agent-working' }, 'agent-working'],
    ['update after an earlier merge', { next: 'update-first' }, 'update-first'],
    ['pull', { next: 'pull-first' }, 'pull-first'],
    [
      'decide about what main took back',
      {
        next: 'nothing-new',
        integration: { ...changes, takenBack: { ...changes, references: ['#80'] } },
      },
      'taken-back',
    ],
    [
      'merge what SpecFlow does not propose',
      { next: 'nothing-new' },
      'records-missing',
      { paths: ['specs/README.md'], count: 1 },
    ],
    [
      'push that first',
      { next: 'nothing-new', published: published('to-push', 0, { records: 1 }) },
      'push-first',
    ],
    [
      'push without a host to ask',
      { canCreate: false, published: published('unpublished', 1) },
      'push-first',
    ],
    [
      'push a branch whose commits another branch of the remote has',
      { canCreate: false, published: published('unpublished') },
      'push-first',
    ],
    ['merge there by hand', { canCreate: false }, 'merge-by-hand'],
    [
      'push although nobody can say what was merged there',
      { canCreate: false, integration: unknown, published: published('to-push', 1) },
      'push-first',
    ],
    ['merge there by hand also then', { canCreate: false, integration: unknown }, 'merge-by-hand'],
    [
      'update a branch the remote does not have any more',
      { canCreate: false, integration: unknown, published: published('unpublished', 1) },
      'unknown',
    ],
    [
      'remove what stops the push',
      { next: undefined, published: published('to-push', 1, { blockers: [isProtected] }) },
      'push-blocked',
      { blocker: isProtected },
    ],
    ['not guess what stops a new one', { next: undefined }, 'unknown'],
    [
      'push what cannot be proposed yet',
      { next: undefined, published: published('to-push', 1) },
      'push-first',
    ],
  ])('is to %s', (_name, facts, reason, details) => {
    const found = whyNotIntegrated({
      branch: 'main',
      integration: changes,
      open: undefined,
      published: published('in-sync'),
      next: 'available',
      canCreate: true,
      ...facts,
    });

    expect(found).toEqual({
      branch: 'main',
      reason,
      ...details,
      ...(facts.open ? { changeRequest: open } : {}),
    });
    expect(notIntegrated(found)).toMatchObject({
      code: 'CLOSE_PREFLIGHT',
      explained: true,
      notIntegrated: found,
    });
  });
});

it('names the branch of the archive after the Specification and the operation', () => {
  const operationId = 'c7a4b0de-1111-4111-8111-111111111111';

  expect(archiveBranch('nevo-12', operationId)).toBe('specflow/archive-nevo-12-c7a4b0de');
  const long = archiveBranch('a'.repeat(300), operationId);
  expect(isFullRef('refs/heads/' + long)).toBe(true);
  expect(long).toMatch(/-c7a4b0de$/u);
});
