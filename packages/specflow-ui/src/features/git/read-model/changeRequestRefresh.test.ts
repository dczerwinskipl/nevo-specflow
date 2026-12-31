import type {
  ChangeRequestCheck,
  CiSummary,
  MergeState,
  ProjectChangeRequest,
} from '@nevo/specflow-contracts/specs';
import { describe, expect, it } from 'vitest';
import {
  detailsActivity,
  FOLLOW_MS,
  listActivity,
  nextRefresh,
  OVERVIEW_FOLLOW_MS,
  overviewActivity,
  projectActivity,
  WAIT_FOR_CHECKS_MS,
} from './changeRequestRefresh';

const provider = { id: 'github', name: 'GitHub', term: 'pull-request' } as const;
const request = (result: CiSummary['result'] | undefined, state: 'open' | 'merged' = 'open') => ({
  number: 1,
  reference: '#1',
  title: 'One',
  url: 'https://github.com/nevo/crm/pull/1',
  state,
  draft: false,
  base: 'main',
  openedAt: '2026-12-26T10:00:00.000Z',
  ...(result ? { ci: { result, required: true, passed: 0, total: 1 } } : {}),
});
const merging = (state: MergeState['state']) => ({
  ...request('passed'),
  merge: {
    state,
    blockers: [],
    headCommit: 'a'.repeat(40),
    base: 'main',
    methods: [],
    commits: 1,
    via: 'merge' as const,
  },
});
const check = (state: ChangeRequestCheck['state'], required = true): ChangeRequestCheck => ({
  id: `${state}/${required}`,
  name: state,
  required,
  state,
});

describe('what CI is doing', () => {
  const list = (...changeRequests: ReturnType<typeof request>[]) =>
    listActivity({
      status: 'available',
      provider,
      can: { push: true, merge: true },
      changeRequests,
    });
  const details = (
    changeRequest: ReturnType<typeof request>,
    checks?: readonly ChangeRequestCheck[],
  ) =>
    detailsActivity({
      status: 'available',
      provider,
      changeRequest,
      ...(checks ? { checks: [...checks] } : {}),
    });

  it('follows the open ones of a list', () => {
    expect(list(request('passed'), request('running'))).toBe('running');
    expect(list(request('not-started'))).toBe('pending');
    expect(list(request('passed'), request('waiting'))).toBe('pending');
    expect(list(request('failed'))).toBe('settled');
    for (const state of ['checking', 'queued', 'auto'] as const) {
      expect(list(merging(state))).toBe('pending');
      expect(details(merging(state), [check('passed')])).toBe('pending');
    }

    expect(list(merging('blocked'))).toBe('settled');
    expect(list(request('running', 'merged'))).toBe('settled');
    expect(list(request(undefined))).toBe('settled');
    expect(list()).toBe('settled');
    expect(listActivity({ status: 'unavailable', reason: 'no-remote' })).toBe('settled');
  });

  it('follows the newest ones of all Specifications as one list', () => {
    const overview = (...changeRequests: ReturnType<typeof request>[]) =>
      overviewActivity({
        status: 'available',
        provider,
        specifications: changeRequests.map((changeRequest) => ({ specId: 'one', changeRequest })),
      });

    expect(overview(request('passed'), request('not-started'))).toBe('pending');
    expect(overview(request('not-started'), request('running'))).toBe('running');
    expect(overview(request('passed'), request('running', 'merged'))).toBe('settled');
  });

  it('follows the open ones of the project, and a check that runs on its integration branch', () => {
    const pull = (
      result: CiSummary['result'],
      merge: ProjectChangeRequest['merge'] = 'allowed',
    ): ProjectChangeRequest => {
      const { state: _state, ...open } = request(result);

      return { ...open, branch: 'feature/one', headCommit: 'a'.repeat(40), merge };
    };

    const project = (isIntegrationRunning: boolean, ...changeRequests: ProjectChangeRequest[]) =>
      projectActivity(
        { status: 'available', provider, changeRequests, merges: { branches: [] } },
        isIntegrationRunning,
      );

    expect(project(false, pull('passed'), pull('running'))).toBe('running');
    expect(project(true)).toBe('running');
    expect(project(false, pull('not-started'))).toBe('pending');
    expect(project(false, pull('passed', 'unknown'))).toBe('pending');
    expect(project(false, pull('waiting'))).toBe('pending');
    expect(project(false, pull('passed'), pull('failed', 'refused'))).toBe('settled');
    expect(project(false)).toBe('settled');
    expect(projectActivity({ status: 'unavailable', reason: 'no-remote' }, true)).toBe('settled');
  });

  it('follows any check that runs or is queued', () => {
    expect(details(request('failed'), [check('failed'), check('running', false)])).toBe('running');
    expect(details(request('running'), [check('queued')])).toBe('running');
  });

  it('expects only a required check, and not one that waits for a person', () => {
    expect(details(request('running'), [check('expected')])).toBe('pending');
    expect(details(request('waiting'), [check('waiting')])).toBe('settled');
    expect(details(request('passed'), [check('passed'), check('waiting', false)])).toBe('settled');
    expect(details(request('not-started'), [])).toBe('pending');
  });
});

describe('when a visible screen reads again', () => {
  const now = Date.parse('2026-12-27T10:00:00.000Z');
  const next = (overrides: Partial<Parameters<typeof nextRefresh>[0]> = {}) =>
    nextRefresh({
      activity: 'settled',
      failure: undefined,
      waitingSince: undefined,
      now,
      ...overrides,
    });

  it('follows while a check runs and stops when none does', () => {
    expect(next({ activity: 'running' })).toBe(FOLLOW_MS);
    expect(next()).toBe(false);
  });

  it('waits two minutes for checks that may never come', () => {
    expect(next({ activity: 'pending', waitingSince: now - WAIT_FOR_CHECKS_MS + 1 })).toBe(
      FOLLOW_MS,
    );
    expect(next({ activity: 'pending', waitingSince: now - WAIT_FOR_CHECKS_MS })).toBe(false);
  });

  it('keeps trying an unreachable host only while the last state still ran', () => {
    expect(next({ activity: 'running', failure: { kind: 'unreachable' } })).toBe(FOLLOW_MS);
    expect(next({ failure: { kind: 'unreachable' } })).toBe(false);
  });

  it('asks about every Specification as seldom as the Runtime reads them', () => {
    expect(next({ activity: 'running', pause: OVERVIEW_FOLLOW_MS })).toBe(OVERVIEW_FOLLOW_MS);
  });

  it('stops where a person has to act first', () => {
    for (const kind of ['no-credentials', 'auth', 'forbidden', 'not-found'] as const) {
      expect(next({ activity: 'running', failure: { kind } })).toBe(false);
    }
  });

  it('comes back when the limit ends, never sooner than the usual pause', () => {
    const limited = (retryAt?: string) =>
      next({
        activity: 'running',
        failure: { kind: 'rate-limited', ...(retryAt ? { retryAt } : {}) },
      });

    expect(limited('2026-12-27T10:40:00.000Z')).toBe(40 * 60_000);
    expect(limited('2026-12-27T09:00:00.000Z')).toBe(FOLLOW_MS);
    expect(limited()).toBe(false);
  });
});
