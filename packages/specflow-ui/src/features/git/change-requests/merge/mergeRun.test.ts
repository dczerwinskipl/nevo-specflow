// @vitest-environment jsdom
import { QueryClient, QueryObserver } from '@tanstack/react-query';
import type { ChangeRequest, MergeChangeRequestRequest } from '@nevo/specflow-contracts/specs';
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { changeRequestKeys } from '../../read-model';
import {
  changeRequestAnswers,
  type ChangeRequestAnswer,
} from '../changeRequestAnswers.stories-support';
import { changeRequestScenarios, fakeChangeRequestsApi } from '../changeRequests.stories-support';
import {
  endMerge,
  forgetMerge,
  isChangedSinceRefusal,
  settleRefusal,
  isShown,
  mayStillCome,
  progressOf,
  startMerge,
  useMergeRun,
} from './mergeRun';

const NOW = new Date('2026-12-27T12:00:00Z').getTime();
const MIN = 60_000;
const request: MergeChangeRequestRequest = {
  headCommit: 'a1'.repeat(20),
  base: 'main',
  via: 'merge',
  method: 'rebase',
};

beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
  localStorage.clear();
});
afterEach(() => {
  cleanup();
  act(() => forgetMerge('nevo-6', 82));
  vi.useRealTimers();
});

const [open] = changeRequestScenarios.passed.changeRequests as [ChangeRequest];
const [queued] = changeRequestScenarios.queued.changeRequests as [ChangeRequest];
const start = (answer: ChangeRequestAnswer, queryClient = new QueryClient()) =>
  startMerge({
    api: fakeChangeRequestsApi('passed', [], changeRequestAnswers[answer]),
    queryClient,
    ref: 'nevo-6',
    number: 82,
    request,
  });
const current = () => renderHook(() => useMergeRun('nevo-6', 82)).result.current;
const progressAt = (at: number, failed?: 'host' | 'specflow') => {
  const run = current();

  return run && progressOf(run, { at, failed });
};

describe('a merge that was asked for', () => {
  it('is forgotten when an older version kept it without the text of the commit', () => {
    const kept = (changes: object) => {
      const run = { request: { ...request, ...changes }, startedAt: NOW, until: NOW };
      localStorage.setItem('nevo-specflow.merge-runs', JSON.stringify({ 'nevo-6/82': run }));

      return current()?.run.request;
    };

    const squash = { method: 'squash', commitTitle: 'feat: form (#82)' };
    expect(kept(squash)).toBeUndefined();
    expect(kept({ ...squash, commitBody: '' })).toMatchObject(squash);
    expect(kept({})).toEqual(request);
  });

  it('is known at once, and stays merged until the pull request shows it', async () => {
    await act(() => start('merged-other-commit'));
    const merged = { kind: 'merged', commit: expect.stringMatching(/^1a2b3c4/) as unknown };
    expect(progressAt(NOW + 3 * MIN, 'host')).toEqual(merged);
    expect(mayStillCome('nevo-6', 82, open)).toBe(true);
    // It waits in the queue of an older read; merged is newer.
    expect(isShown(current()!.run, queued)).toBe(false);

    vi.setSystemTime(NOW + 60 * MIN);
    expect(progressAt(Date.now())).toEqual(merged);
    expect(mayStillCome('nevo-6', 82, open)).toBe(true);
    expect(mayStillCome('nevo-6', 82, { ...open, state: 'merged' })).toBe(false);
    expect(isShown(current()!.run, { state: 'merged' })).toBe(true);
  });

  it('was of another repository when its pull request has another commit', async () => {
    await act(() => start('merged-other-commit'));
    const { run } = current()!;
    const withHead = (headCommit: string) => ({
      ...open,
      merge: { ...open.merge!, headCommit },
    });
    const read = { at: NOW + MIN };
    expect(isShown(run, withHead(request.headCommit), read)).toBe(false);
    expect(isShown(run, withHead(run.mergedCommit!), read)).toBe(false);
    const other = withHead('f0'.repeat(20));
    expect(isShown(run, other, read)).toBe(true);
    expect(mayStillCome('nevo-6', 82, other, read)).toBe(false);
    // Not by what was read before the answer, by a read that failed, or without a commit.
    expect(isShown(run, other, { at: NOW - 1 })).toBe(false);
    expect(isShown(run, other, { ...read, failed: 'host' })).toBe(false);
    expect(isShown(run, { state: 'open' }, read)).toBe(false);
  });

  it('is over in another tab only after a read of its own', async () => {
    await act(() => start('merge-lost'));
    vi.setSystemTime(NOW + MIN);
    act(() => endMerge('nevo-6', 82));
    const { run } = current()!;
    expect(isShown(run, open, { at: NOW + 1 })).toBe(false);
    expect(mayStillCome('nevo-6', 82, open, { at: NOW + 1 })).toBe(true);
    expect(isShown(run, open, { at: NOW + MIN })).toBe(true);
    // Unless it is known to be merged: the read is behind.
    expect(isShown({ ...run, done: 'merged' }, open, { at: NOW + MIN })).toBe(false);
    const { result } = renderHook(() => useMergeRun('nevo-6', 82));
    await act(() => vi.advanceTimersByTimeAsync(16 * MIN));
    expect(result.current).toBeUndefined();
  });

  it('is in the queue until a read shows it there, or long after that it left', async () => {
    await act(() => start('merge-queued'));
    const { run } = current()!;
    expect(progressAt(NOW)).toEqual({ kind: 'queued' });
    expect(isShown(run, queued)).toBe(true);
    expect(isShown(run, open, { at: NOW + MIN })).toBe(false);
    expect(isShown(run, open, { at: NOW + 3 * MIN, failed: 'host' })).toBe(false);
    expect(isShown(run, open, { at: NOW + 3 * MIN })).toBe(true);
  });

  it('is known before the pull request is read again', async () => {
    const queryClient = new QueryClient();
    vi.spyOn(queryClient, 'invalidateQueries').mockReturnValue(new Promise(() => undefined));
    void start('merged', queryClient);
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(progressAt(NOW)).toEqual({ kind: 'merged' });
  });

  it('forgets an old refusal also in a tab that stays open', async () => {
    await act(() => start('merge-refused'));
    const { result } = renderHook(() => useMergeRun('nevo-6', 82));
    expect(result.current?.run.refusal).toBeDefined();
    await act(() => vi.advanceTimersByTimeAsync(16 * MIN));
    expect(result.current).toBeUndefined();
  });

  it('did not fail because its answer was lost: a later read decides', async () => {
    await act(() => start('merge-lost'));

    expect(progressAt(NOW)).toEqual({ kind: 'checking' });
    expect(mayStillCome('nevo-6', 82)).toBe(true);
    expect(progressAt(NOW + 3 * MIN)).toEqual({ kind: 'not-confirmed' });
    expect(progressAt(NOW + 3 * MIN, 'host')).toEqual({ kind: 'unknown', silent: 'host' });
    expect(progressAt(NOW + 3 * MIN, 'specflow')).toEqual({ kind: 'unknown', silent: 'specflow' });
  });

  it.each<[ChangeRequestAnswer, unknown]>([
    ['merge-not-confirmed', { kind: 'not-confirmed' }],
    ['merge-other', { kind: 'other', method: 'rebase' }],
    ['merge-busy', { kind: 'other' }],
    ['merge-closing', { kind: 'refused', refusal: { reason: 'closing' } }],
    ['merge-refused', { kind: 'refused', refusal: { reason: 'refused' } }],
    ['merge-forbidden', { kind: 'refused', refusal: { reason: 'not-permitted' } }],
    ['merge-not-found', { kind: 'refused', refusal: { reason: 'not-found' } }],
    ['merge-not-sent', { kind: 'refused', refusal: { reason: 'not-sent' } }],
  ])('%s', async (answer, progress) => {
    await act(() => start(answer));
    expect(progressAt(Date.now())).toEqual(progress);
  });

  it('says why nothing was merged once the pull request was read, whatever else is read', async () => {
    const client = new QueryClient();
    const list = vi.fn(() => new Promise<never>(() => undefined));
    let read: (() => void) | undefined;
    const details = vi.fn(() => new Promise<string>((resolve) => (read = () => resolve('open'))));
    client.setQueryData(changeRequestKeys.list('nevo-6'), 'before');
    client.setQueryData(changeRequestKeys.details('nevo-6', 82), 'before');
    for (const [queryKey, queryFn] of [
      [changeRequestKeys.list('nevo-6'), list],
      [changeRequestKeys.details('nevo-6', 82), details],
    ] as const) {
      new QueryObserver(client, { queryKey, queryFn, staleTime: Infinity }).subscribe(vi.fn());
    }

    const merge = start('merge-refused', client);
    await act(() => vi.advanceTimersByTimeAsync(10));
    expect(progressAt(NOW)).toEqual({ kind: 'sending' });
    expect(list).toHaveBeenCalledOnce();
    expect(details).toHaveBeenCalledOnce();

    read!();
    await act(() => merge);
    expect(progressAt(NOW)).toMatchObject({ kind: 'refused' });
    client.clear();
  });

  it('was refused for the pull request as it was read then, until that one changes', async () => {
    const client = new QueryClient();
    const { merge, ci } = open;
    const as = { headCommit: 'a1'.repeat(20), merge: merge!, ci: ci! };
    client.setQueryData(changeRequestKeys.details('nevo-6', 82), {
      status: 'available',
      changeRequest: { ...open, ...as },
    });
    await act(() => start('merge-refused', client));
    const { run } = current()!;

    expect(isChangedSinceRefusal(run, { ...as })).toBe(false);
    // The host only looks at it again.
    expect(isChangedSinceRefusal(run, { ...as, merge: { ...merge!, state: 'checking' } })).toBe(
      false,
    );
    for (const change of [
      { headCommit: 'b2'.repeat(20) },
      { merge: { ...merge!, state: 'blocked' as const } },
      { ci: { ...ci!, result: 'failed' as const } },
    ]) {
      expect(isChangedSinceRefusal(run, { ...as, ...change })).toBe(true);
    }

    client.clear();
  });

  it('was refused while the host still looked at it: its first answer is the one to compare', async () => {
    const client = new QueryClient();
    const merge = { ...open.merge!, state: 'checking' as const };
    const as = { headCommit: 'a1'.repeat(20), merge, ci: open.ci! };
    client.setQueryData(changeRequestKeys.details('nevo-6', 82), {
      status: 'available',
      changeRequest: { ...open, ...as },
    });
    await act(() => start('merge-refused', client));
    const ready = { ...as, merge: { ...merge, state: 'ready' as const } };
    const isChanged = (now: Parameters<typeof isChangedSinceRefusal>[1]) =>
      isChangedSinceRefusal(current()!.run, now);

    expect(isChanged(ready)).toBe(false);
    expect(isChanged({ ...ready, headCommit: 'b2'.repeat(20) })).toBe(true);
    expect(isChanged({ ...ready, ci: { ...as.ci, result: 'failed' } })).toBe(true);

    act(() => settleRefusal('nevo-6', 82, ready));
    expect(isChanged(as)).toBe(false);
    expect(isChanged(ready)).toBe(false);
    expect(isChanged({ ...as, merge: { ...merge, state: 'blocked' } })).toBe(true);
    // Only the first one counts.
    act(() => settleRefusal('nevo-6', 82, { ...as, merge: { ...merge, state: 'blocked' } }));
    expect(isChanged(ready)).toBe(false);
    client.clear();
  });

  it('is asked for once at a time', async () => {
    void start('merging');
    expect(progressAt(NOW)).toEqual({ kind: 'sending' });
    const merge = vi.fn(() => Promise.resolve({ result: 'merged' as const }));
    await startMerge({
      api: { ...fakeChangeRequestsApi('passed'), merge },
      queryClient: new QueryClient(),
      ref: 'nevo-6',
      number: 82,
      request,
    });
    expect(merge).not.toHaveBeenCalled();
  });

  it('is found again after a reload, and forgotten when it is old', async () => {
    const stored = JSON.stringify({
      'nevo-6/80': { request, startedAt: NOW - 1 * MIN, until: NOW + MIN },
      'nevo-6/79': { request, startedAt: NOW - 20 * MIN, until: NOW - 18 * MIN },
    });
    localStorage.setItem('nevo-specflow.merge-runs', stored);
    vi.resetModules();
    const reloaded = await import('./mergeRun');

    expect(reloaded.mayStillCome('nevo-6', 80)).toBe(true);
    expect(reloaded.mayStillCome('nevo-6', 79)).toBe(false);
  });
});
