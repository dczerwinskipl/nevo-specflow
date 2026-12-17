import { QueryClient } from '@tanstack/react-query';
import { describe, expect, it } from 'vitest';
import { ApiError } from '../../../api';
import {
  createFakeCommitChangesApi,
  fakeChangedFile,
  fakeManifest,
  FAKE_SHA,
} from './api.stories-support';
import { createPatchReader, PatchUnavailableError } from './loading/patchReader';
import { commitChangesKeys, patchQueryOptions, retryOnceOnServerFailure } from './queries';
import { sourceKey } from './source';

const apiError = (kind: ApiError['kind'], status?: number, reason?: 'not-in-runtime') =>
  new ApiError({
    kind,
    operation: 'git.changes',
    outcome: 'not-applied',
    retryable: true,
    status,
    reason,
  });

describe('retryOnceOnServerFailure', () => {
  it.each([
    ['a server error', apiError('server', 500), true],
    ['an unavailable repository', apiError('unavailable', 503), true],
    ['no network', apiError('network'), true],
    ['a timeout', apiError('timeout'), true],
    ['a file Git could not read', new PatchUnavailableError('a.ts', 'git-timeout'), true],
    ['a commit not found', apiError('not-found', 404), false],
    ['a refusal', apiError('forbidden', 403), false],
    ['a validation error', apiError('validation', 400), false],
    [
      'a feature this Runtime does not serve',
      apiError('unavailable', 503, 'not-in-runtime'),
      false,
    ],
    ['a programming error', new TypeError('x'), false],
  ])('%s: %s', (_name, error, retried) => {
    expect(retryOnceOnServerFailure(0, error)).toBe(retried);
    expect(retryOnceOnServerFailure(1, error)).toBe(false);
  });
});

describe('cache identity', () => {
  it('keys a patch by repository, commit and path', () => {
    expect(commitChangesKeys.patch('repo-1', FAKE_SHA, 'src/a.ts', false)).toEqual([
      'git',
      'changes',
      'patch',
      'repo-1',
      FAKE_SHA,
      'src/a.ts',
      'batched',
    ]);
    expect(commitChangesKeys.manifest('spec-1', FAKE_SHA)).toEqual([
      'git',
      'changes',
      'manifest',
      'spec-1',
      FAKE_SHA,
    ]);
  });

  it('never shares a patch between two repositories with the same commit and path', async () => {
    const file = fakeChangedFile('src/a.ts');
    const first = fakeManifest([file], 'repo-1');
    const second = fakeManifest([file], 'repo-2');
    const api = createFakeCommitChangesApi({ commits: { [FAKE_SHA]: first } });
    const client = new QueryClient();

    await client.fetchQuery(
      patchQueryOptions(createPatchReader(api, 'spec-1', first), file, false),
    );
    await client.fetchQuery(
      patchQueryOptions(createPatchReader(api, 'spec-1', first), file, false),
    );
    await client.fetchQuery(
      patchQueryOptions(createPatchReader(api, 'spec-2', second), file, false),
    );

    expect(api.calls).toHaveLength(2);
  });

  it('names a commit source as its tab instance', () => {
    expect(sourceKey({ kind: 'commit', specId: 'spec-1', sha: FAKE_SHA })).toBe(
      `commit:${FAKE_SHA}`,
    );
  });
});
