import { expect, it, vi } from 'vitest';

import { createMergedChanges } from './merged-changes';
import type { HostedChangeRequest } from './port';
import type { HostedBranch, HostingRead } from './reads';
import type { ChangeRequestHost, ChangeRequestSource } from './source';

const merged = {
  reference: '#1',
  state: 'merged',
  headCommit: 'a'.repeat(40),
  mergeCommit: 'b'.repeat(40),
  base: 'main',
} as HostedChangeRequest;
const { state: _state, ...fact } = merged;

function sourceOf(
  ofBranch: () => Promise<HostingRead<HostedBranch>>,
  fields: Partial<ChangeRequestSource> = {},
): ChangeRequestSource {
  return {
    host: () => Promise.resolve({ status: 'ready', ofBranch } as unknown as ChangeRequestHost),
    branchOf: () => Promise.resolve({ branch: 'feature/a' }),
    creatable: () => Promise.reject(new Error('not expected')),
    branches: () => Promise.reject(new Error('not expected')),
    ...fields,
  };
}

const read = (value: HostingRead<HostedBranch>) => vi.fn(() => Promise.resolve(value));

it('gives the merged change requests, also from before a read that failed', async () => {
  const changes = [
    { ...merged, reference: '#3', state: 'open' } as HostedChangeRequest,
    { ...merged, reference: '#2', state: 'closed' } as HostedChangeRequest,
    merged,
  ];
  const answer = { value: { changes, fork: false }, failure: { kind: 'unreachable' } as const };

  expect(await createMergedChanges(sourceOf(read(answer)))('spec')).toEqual([fact]);
});

it('gives none without an answer of a host in time', async () => {
  const never = sourceOf(() => new Promise(() => undefined));
  const refused = sourceOf(read({}), { branchOf: () => Promise.reject(new Error('no checkout')) });
  const ofBranch = read({ value: { changes: [merged], fork: false } });
  const without = sourceOf(ofBranch, { host: () => Promise.resolve({ status: 'no-remote' }) });
  const detached = sourceOf(ofBranch, { branchOf: () => Promise.resolve({}) });

  for (const source of [never, refused, without, detached]) {
    expect(await createMergedChanges(source, 10)('spec')).toEqual([]);
  }

  expect(ofBranch).not.toHaveBeenCalled();
});
