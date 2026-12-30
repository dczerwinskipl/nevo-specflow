// @vitest-environment jsdom
import { QueryClientProvider, type QueryClient } from '@tanstack/react-query';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ContinueReadiness } from '@nevo/specflow-contracts/specs';
import { TestServicesRouterContext } from '../../../../../test-support/app/TestServicesRouterContext';
import { createSpecFlowQueryClient } from '../../../../app/queryClient';
import { createSpecFlowAppServices } from '../../../../services';
import { readinessOf } from '../../branch-update/BranchUpdate.stories-support';
import { filesOfReadiness, shownOf } from '../../branch-update/reviewedFiles';
import type { CommitChangesApi } from '../../changes/api';
import { fakeWorktree } from '../../changes/api.stories-support';
import { commitChangesKeys } from '../../changes/queries';
import { SPEC } from '../reads.stories-support';
import { takenOutList, takenOutReadiness } from './takenOut.test-support';
import { isOtherContent, useMergeDiff } from './useMergeDiff';

afterEach(cleanup);

const PATH = 'src/booking/api.ts';
const at = (letter: string): string => letter.repeat(64);

/** The merge as the status says it, once its only file holds `content`. */
const filesAt = (content: string | undefined): ContinueReadiness => {
  const readiness = readinessOf([{ path: PATH, kind: 'content' }], 'all');

  return {
    ...readiness,
    conflicts: readiness.conflicts.map(({ content: _content, ...state }) => ({
      ...state,
      ...(content === undefined ? {} : { content }),
    })),
    reviewFingerprint: content ?? at('f'),
  };
};

const listAt = (content: string) => fakeWorktree([{ path: PATH, content }]);

describe('whether two reads know the same content', () => {
  it.each([
    ['the same', at('1'), at('1'), false],
    ['another one', at('1'), at('2'), true],
    ['not named by the status', undefined, at('2'), false],
  ])('%s', (_what, status, list, isOther) => {
    expect(isOtherContent(filesAt(status), listAt(list))).toBe(isOther);
  });

  it('is another one where the list could not open it, and not where it has no such file', () => {
    expect(
      isOtherContent(filesAt(at('1')), fakeWorktree([{ path: PATH, content: undefined }])),
    ).toBe(true);
    expect(isOtherContent(filesAt(at('1')), { files: [] })).toBe(false);
  });
});

describe('a file taken out of the index alone, which stays on disk', () => {
  it('is deleted by the merge, and the list agrees', () => {
    expect(isOtherContent(takenOutReadiness, takenOutList)).toBe(false);
    const listed = new Map(takenOutList.files.map(({ path, content }) => [path, content]));
    expect(
      [...filesOfReadiness(takenOutReadiness)].map(([path, file]) => [
        path,
        shownOf(path, file, listed),
      ]),
    ).toEqual(['both.txt', 'theirs.txt', 'added.txt'].map((path) => [path, 'absent']));
  });

  it('is another one as long as the list was read before that', () => {
    const before = fakeWorktree([
      { path: 'both.txt', content: at('b'), unmerged: true },
      { path: 'theirs.txt', status: 'A', content: at('c'), unmerged: true },
    ]);
    expect(isOtherContent(takenOutReadiness, before)).toBe(true);
    expect(isOtherContent(takenOutReadiness, { files: before.files.slice(1) })).toBe(true);
  });

  it('is not a new file that was deleted after the list was read', () => {
    const files = [{ path: 'new.txt', change: 'untracked', present: false } as const];
    const list = fakeWorktree([{ path: 'new.txt', status: 'A', untracked: true }]);
    for (const merge of [
      { conflicts: [], outsideChanges: files, included: [] },
      { conflicts: [], outsideChanges: [], included: files },
    ]) {
      expect(isOtherContent(merge, list)).toBe(true);
    }
  });
});

describe('the changes beside a merge that waits', () => {
  /** `list`: what the disk holds when the list is read. */
  function follow(first: ContinueReadiness | undefined, list: { content: string }) {
    const client: QueryClient = createSpecFlowQueryClient();
    const read = vi.fn(() => Promise.resolve(listAt(list.content)));
    const readStatus = vi.fn();
    const services = createSpecFlowAppServices({
      commitChangesApi: { worktreeManifest: read } as unknown as CommitChangesApi,
    });
    const wrapper = ({ children }: { readonly children: ReactNode }) => (
      <QueryClientProvider client={client}>
        <TestServicesRouterContext services={services}>{children}</TestServicesRouterContext>
      </QueryClientProvider>
    );
    const mergeAt = (ofStatus?: ContinueReadiness, confirmed = ofStatus) =>
      ofStatus && confirmed && { ofStatus, confirmed };
    const hook = renderHook(
      ({ merge }) => useMergeDiff(SPEC, merge, { canRead: true, readMerge: readStatus }),
      {
        wrapper,
        initialProps: { merge: mergeAt(first) },
      },
    );

    return {
      client,
      read,
      readStatus,
      shown: () => hook.result.current.shown,
      shownOf: (path: string) => hook.result.current.shownOf(path),
      readAgain: () => act(() => hook.result.current.readAgain()),
      /** `confirmed`: what was read for the owner's choice, when it is not the status. */
      now: (files: ContinueReadiness | undefined, confirmed?: ContinueReadiness) =>
        hook.rerender({ merge: mergeAt(files, confirmed) }),
    };
  }

  it('read the list again when the merge has another content, and stay behind until then', async () => {
    const disk = { content: at('1') };
    const page = follow(filesAt(at('1')), disk);
    await waitFor(() => expect(page.read).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(page.shown()).toBe('current'));

    // An agent wrote the file: the status says so first.
    disk.content = at('2');
    page.now(filesAt(at('2')));
    expect(page.shown()).not.toBe('current');
    await waitFor(() => expect(page.shown()).toBe('current'));
    expect(page.read).toHaveBeenCalledTimes(2);
    expect(page.readStatus).not.toHaveBeenCalled();
  });

  it('ask for the status once when the list is the newer of the two', async () => {
    const disk = { content: at('1') };
    const page = follow(filesAt(at('1')), disk);
    await waitFor(() => expect(page.read).toHaveBeenCalledTimes(1));

    disk.content = at('2');
    await act(() =>
      page.client.invalidateQueries({ queryKey: commitChangesKeys.manifest(SPEC, 'current') }),
    );
    await waitFor(() => expect(page.readStatus).toHaveBeenCalledTimes(1));
    expect(page.shown()).toBe('behind');

    page.now(filesAt(at('2')));
    await waitFor(() => expect(page.shown()).toBe('current'));
    expect(page.readStatus).toHaveBeenCalledTimes(1);
  });

  it('are read again also where nobody names the content', async () => {
    const page = follow(filesAt(undefined), { content: at('1') });
    await waitFor(() => expect(page.read).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(page.shown()).toBe('current'));

    page.now({ ...filesAt(undefined), reviewFingerprint: at('e') });
    await waitFor(() => expect(page.read).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(page.shown()).toBe('current'));
  });

  it('stay behind after a read that failed, until they are read again', async () => {
    const disk = { content: at('1') };
    const page = follow(filesAt(at('1')), disk);
    await waitFor(() => expect(page.read).toHaveBeenCalledTimes(1));
    page.read.mockRejectedValueOnce(new Error('offline'));
    disk.content = at('2');
    page.now(filesAt(at('2')));
    await waitFor(() => expect(page.shown()).toBe('behind'));

    page.readAgain();
    await waitFor(() => expect(page.shown()).toBe('current'));
  });

  it('are read again with the status, once, when the choice was answered for another content', async () => {
    const page = follow(filesAt(at('1')), { content: at('1') });
    await waitFor(() => expect(page.shown()).toBe('current'));

    // It goes on to differ: nothing asks again and again.
    page.now(filesAt(at('1')), filesAt(at('2')));
    expect(page.shown()).not.toBe('current');
    await waitFor(() => expect(page.shown()).toBe('behind'));
    expect(page.readStatus).toHaveBeenCalledTimes(1);
    expect(page.read).toHaveBeenCalledTimes(2);

    page.now(filesAt(at('1')));
    await waitFor(() => expect(page.shown()).toBe('current'));
  });

  it('are none before the first read, and after one that failed', async () => {
    const page = follow(undefined, { content: at('1') });
    page.read.mockRejectedValue(new Error('offline'));
    page.now(filesAt(at('1')));
    expect(page.shown()).toBe('loading');
    await waitFor(() => expect(page.shown()).toBe('unread'));

    page.read.mockResolvedValue(listAt(at('1')));
    page.readAgain();
    await waitFor(() => expect(page.shown()).toBe('current'));
  });

  it('are nobody’s concern without a merge', async () => {
    const page = follow(undefined, { content: at('1') });
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
    expect(page.read).not.toHaveBeenCalled();
    expect(page.shown()).toBe('current');
  });
});
