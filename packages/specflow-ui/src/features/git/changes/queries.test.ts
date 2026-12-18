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

const noStale = () => undefined;

describe('retryOnceOnServerFailure', () => {
  it.each([
    ['a server error', apiError('server', 500), true],
    ['an unavailable repository', apiError('unavailable', 503), true],
    ['no network', apiError('network'), true],
    ['a timeout', apiError('timeout'), true],
    ['a file Git could not read', new PatchUnavailableError('a.ts', 'git-timeout'), true],
    ['a commit not found', apiError('not-found', 404), false],
    ['changed read settings (the manifest is read again)', apiError('conflict', 409), false],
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
  it('keys a patch by repository, read key, commit and path', () => {
    expect(commitChangesKeys.patch('repo-1', 'k'.repeat(32), FAKE_SHA, 'src/a.ts', false)).toEqual([
      'git',
      'changes',
      'patch',
      'repo-1',
      'k'.repeat(32),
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
      patchQueryOptions(
        createPatchReader(api, { kind: 'commit', specId: 'spec-1', sha: FAKE_SHA }, first, noStale),
        file,
        false,
      ),
    );
    await client.fetchQuery(
      patchQueryOptions(
        createPatchReader(api, { kind: 'commit', specId: 'spec-1', sha: FAKE_SHA }, first, noStale),
        file,
        false,
      ),
    );
    await client.fetchQuery(
      patchQueryOptions(
        createPatchReader(
          api,
          { kind: 'commit', specId: 'spec-2', sha: FAKE_SHA },
          second,
          noStale,
        ),
        file,
        false,
      ),
    );

    expect(api.calls).toHaveLength(2);
  });

  it('never shares a patch between two read keys of one repository', async () => {
    const file = fakeChangedFile('src/a.ts');
    const before = fakeManifest([file], 'repo-1', '1'.repeat(32));
    const after = fakeManifest([file], 'repo-1', '2'.repeat(32));
    const client = new QueryClient();

    const first = createFakeCommitChangesApi({ commits: { [FAKE_SHA]: before } });
    await client.fetchQuery(
      patchQueryOptions(
        createPatchReader(
          first,
          { kind: 'commit', specId: 'spec-1', sha: FAKE_SHA },
          before,
          noStale,
        ),
        file,
        false,
      ),
    );
    const second = createFakeCommitChangesApi({ commits: { [FAKE_SHA]: after } });
    await client.fetchQuery(
      patchQueryOptions(
        createPatchReader(
          second,
          { kind: 'commit', specId: 'spec-1', sha: FAKE_SHA },
          after,
          noStale,
        ),
        file,
        false,
      ),
    );

    expect([first.calls.length, second.calls.length]).toEqual([1, 1]);
  });

  it('names a commit source as its tab instance', () => {
    expect(sourceKey({ kind: 'commit', specId: 'spec-1', sha: FAKE_SHA })).toBe(
      `commit:${FAKE_SHA}`,
    );
  });
});
