import { HttpClientError } from '@nevo/http-client';
import type { NotIntegrated, SpecificationClosing } from '@nevo/specflow-contracts/specs';
import { ApiError } from '../../../api';

/** When the stories of a Close happen, for `fixedClock`. */
export const CLOSING_CLOCK = '2026-12-30T15:20:00.000Z';

/** By that clock, whatever the time is. */
export const beforeClosing = (minutes: number) =>
  new Date(Date.parse(CLOSING_CLOCK) - minutes * 60_000).toISOString();

export const ARCHIVE_REQUEST = { number: 83, url: 'https://github.com/nevo/nevo-crm/pull/83' };

const waiting = (more: Partial<SpecificationClosing> = {}): SpecificationClosing => ({
  operationId: '6f2cf0b5-7a53-4a59-9d0c-3f1f1b8d9a10',
  step: 'waiting',
  startedAt: beforeClosing(4),
  changeRequest: ARCHIVE_REQUEST,
  ...more,
});

/** A Close through a pull request, by what it waits for. */
export const closings = {
  'ci-running': () => waiting({ standing: { kind: 'ci-running', at: beforeClosing(3) } }),
  /** The first minutes: no check exists yet. */
  'first-check': () =>
    waiting({
      standing: { kind: 'ci-running', at: beforeClosing(1) },
      firstCheckUntil: beforeClosing(-2),
    }),
  'ci-silent': () => waiting({ standing: { kind: 'ci-silent', at: beforeClosing(1) } }),
  'ci-failed': () => waiting({ standing: { kind: 'ci-failed', at: beforeClosing(1) } }),
  review: () => waiting({ standing: { kind: 'review', at: beforeClosing(1) } }),
  'merge-by-hand': () => waiting({ standing: { kind: 'merge-by-hand', at: beforeClosing(1) } }),
  'files-changed': () => waiting({ standing: { kind: 'files-changed', at: beforeClosing(1) } }),
  /** The person who closed it may not any more. */
  'not-allowed': () => waiting({ standing: { kind: 'not-allowed', at: beforeClosing(1) } }),
  cancelling: () => waiting({ cancelling: true }),
  /** Closed, and SpecFlow goes on by itself. */
  worktree: () => waiting({ step: 'worktree', closedAt: beforeClosing(1) }),
  /** Closed, and another program holds the worktree. */
  'worktree-in-use': () =>
    waiting({ step: 'worktree', closedAt: beforeClosing(4), cleanup: 'files-in-use' }),
  /** Closed, and the local `main` cannot follow. */
  'main-behind': () =>
    waiting({
      step: 'local-branch',
      closedAt: beforeClosing(12),
      standing: { kind: 'main-not-level', reason: 'own-commits', count: 2, at: beforeClosing(12) },
    }),
} satisfies Record<string, () => SpecificationClosing>;

export type ClosingScenario = keyof typeof closings;

/** The answer to a Close whose branch is not in the integration branch. */
export const refusedAs = (notIntegrated: NotIntegrated) =>
  new ApiError({
    kind: 'conflict',
    operation: 'spec-close-preflight',
    outcome: 'not-applied',
    retryable: false,
    status: 409,
    code: 'CLOSE_PREFLIGHT',
    cause: new HttpClientError('refused', {
      kind: 'http',
      status: 409,
      data: { error: 'CLOSE_PREFLIGHT', code: 'CLOSE_PREFLIGHT', message: '', notIntegrated },
    }),
  });
