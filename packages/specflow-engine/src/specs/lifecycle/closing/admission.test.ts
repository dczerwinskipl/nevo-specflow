import { describe, expect, it } from 'vitest';

import type { BranchRemoteState } from '../../branch-remote';
import { isFullRef } from '../../../version-control/git/refs';
import { notIntegrated } from '../admission/refusals';
import { archiveBranch, whyNotIntegrated } from './admission';

type Facts = Parameters<typeof whyNotIntegrated>[0];

const published = (
  state: 'unpublished' | 'in-sync' | 'to-push' | 'to-pull' | 'diverged',
  code = 0,
): BranchRemoteState => ({
  remote: { name: 'origin' },
  blockers: [],
  branch: {
    name: 'feature',
    head: 'a'.repeat(40),
    state,
    outgoing: { code, records: 2 },
    incoming: { total: 0 },
  },
});
const open = { number: 80, url: 'https://host.example/shop/pull/80' };

describe('the one thing to do before a Close through a change request', () => {
  it.each<[string, Partial<Facts>, string]>([
    ['merge the open one', { open }, 'request-open'],
    [
      'merge it also when only records are newer',
      { open, published: published('to-push') },
      'request-open',
    ],
    ['merge it although nobody can compare', { open, integration: 'unknown' }, 'request-open'],
    ['push code it does not have', { open, published: published('to-push', 1) }, 'push-first'],
    ['pull what is only on the remote', { open, published: published('to-pull') }, 'pull-first'],
    ['pull before the push', { open, published: published('diverged', 1) }, 'pull-first'],
    ['never guess', { integration: 'unknown' }, 'unknown'],
    ['create one', {}, 'request-missing'],
    ['wait for the agent', { next: 'agent-working' }, 'agent-working'],
    ['update after an earlier merge', { next: 'update-first' }, 'update-first'],
    ['pull', { next: 'pull-first' }, 'pull-first'],
    ['look at what main took back', { next: 'nothing-new' }, 'taken-back'],
    [
      'push without a host to ask',
      { canCreate: false, published: published('unpublished', 1) },
      'push-first',
    ],
    ['merge there by hand', { canCreate: false }, 'merge-by-hand'],
    ['not guess what stops a new one', { next: undefined }, 'unknown'],
    [
      'push what cannot be proposed yet',
      { next: undefined, published: published('to-push', 1) },
      'push-first',
    ],
  ])('is to %s', (_name, facts, reason) => {
    const found = whyNotIntegrated({
      branch: 'main',
      integration: 'changes',
      open: undefined,
      published: published('in-sync'),
      next: 'available',
      canCreate: true,
      ...facts,
    });

    expect(found).toEqual({
      branch: 'main',
      reason,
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
