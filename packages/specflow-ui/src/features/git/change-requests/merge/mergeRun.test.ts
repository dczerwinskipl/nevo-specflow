// @vitest-environment jsdom
import { QueryClient } from '@tanstack/react-query';
import type { MergeChangeRequestRequest } from '@nevo/specflow-contracts/specs';
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  changeRequestAnswers,
  type ChangeRequestAnswer,
} from '../changeRequestAnswers.stories-support';
import { fakeChangeRequestsApi } from '../changeRequests.stories-support';
import { forgetMerge, mayStillCome, progressOf, startMerge, useMergeRun } from './mergeRun';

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
  act(() => forgetMerge('nevo-6', 82));
  vi.useRealTimers();
});

const start = (answer: ChangeRequestAnswer) =>
  startMerge({
    api: fakeChangeRequestsApi('passed', [], changeRequestAnswers[answer]),
    queryClient: new QueryClient(),
    specId: 'nevo-6',
    number: 82,
    request,
  });
const current = () => renderHook(() => useMergeRun('nevo-6', 82)).result.current;
const progressAt = (at: number, failed?: 'host' | 'specflow') => {
  const run = current();

  return run && progressOf(run, { at, failed });
};

describe('a merge that was asked for', () => {
  it('is over when the Runtime says that it is merged or queued', async () => {
    await act(() => start('merged'));
    expect(current()).toBeUndefined();
    await act(() => start('merge-queued'));
    expect(current()).toBeUndefined();
  });

  it('keeps the commit that was merged in place of the confirmed one', async () => {
    await act(() => start('merged-other-commit'));
    expect(current()?.run.mergedCommit).toMatch(/^1a2b3c4/);
    expect(mayStillCome('nevo-6', 82)).toBe(false);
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
    ['merge-refused', { kind: 'refused', refusal: { reason: 'refused' } }],
    ['merge-forbidden', { kind: 'refused', refusal: { reason: 'not-permitted' } }],
    ['merge-not-found', { kind: 'refused', refusal: { reason: 'not-found' } }],
    ['merge-not-sent', { kind: 'refused', refusal: { reason: 'not-sent' } }],
  ])('%s', async (answer, progress) => {
    await act(() => start(answer));
    expect(progressAt(Date.now())).toEqual(progress);
  });

  it('is asked for once at a time', async () => {
    void start('merging');
    expect(progressAt(NOW)).toEqual({ kind: 'sending' });
    const merge = vi.fn(() => Promise.resolve({ result: 'merged' as const }));
    await startMerge({
      api: { ...fakeChangeRequestsApi('passed'), merge },
      queryClient: new QueryClient(),
      specId: 'nevo-6',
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
