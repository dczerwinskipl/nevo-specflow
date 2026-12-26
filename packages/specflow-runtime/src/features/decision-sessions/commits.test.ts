import {
  flushDocumentCommits,
  resolveSpecificationForRead,
  type SpecFlowEngine,
} from '@nevo/specflow-engine';
import { expect, it, vi } from 'vitest';

import { commitsMade } from './commits';

vi.mock('@nevo/specflow-engine', async (original) => ({
  ...(await original<typeof import('@nevo/specflow-engine')>()),
  flushDocumentCommits: vi.fn(),
  resolveSpecificationForRead: vi.fn(),
}));

const engine = {} as SpecFlowEngine;
const holds = (cause: string, kind: string, timedOut = false) => ({
  remaining: { workspaceId: 'w', cause, operationIds: ['o'], operations: [{ kind }] },
  timedOut,
});

it.each([
  ['nothing is left', { remaining: undefined, timedOut: false }, undefined],
  ['a commit failed', holds('commit-failed', 'document-change'), 'owner-state-uncommitted'],
  [
    'changes wait behind a failed one',
    holds('commit-pending', 'document-change'),
    'owner-state-uncommitted',
  ],
  ['they take long', holds('commit-pending', 'document-change', true), 'checkout-busy'],
  ['the owner commits by hand', holds('commit-pending', 'manual-commit'), 'checkout-busy'],
])('says whether an agent can start after the commits: %s', async (_name, outcome, reason) => {
  vi.mocked(resolveSpecificationForRead).mockResolvedValue({
    status: 'available',
    workspaceId: 'w',
    workspaceRoot: '/checkout',
  } as never);
  vi.mocked(flushDocumentCommits).mockResolvedValue(outcome as never);
  const refused = await commitsMade(engine, 'spec-1').catch((error: unknown) => error);
  expect(flushDocumentCommits).toHaveBeenCalledWith(
    engine,
    { workspaceId: 'w', root: '/checkout' },
    expect.anything(),
  );
  if (reason === undefined) {
    expect(refused).toBeUndefined();
  } else {
    expect(refused).toMatchObject({ option: { reason } });
  }
});
