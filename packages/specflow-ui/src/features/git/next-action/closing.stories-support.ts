import { HttpClientError } from '@nevo/http-client';
import type { NotIntegrated, SpecificationClosing } from '@nevo/specflow-contracts/specs';
import { ApiError } from '../../../api';

const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();

export const ARCHIVE_REQUEST = { number: 83, url: 'https://github.com/nevo/nevo-crm/pull/83' };

const waiting = (more: Partial<SpecificationClosing> = {}): SpecificationClosing => ({
  operationId: '6f2cf0b5-7a53-4a59-9d0c-3f1f1b8d9a10',
  step: 'waiting',
  startedAt: minutesAgo(4),
  changeRequest: ARCHIVE_REQUEST,
  ...more,
});

/** A Close through a pull request, by what it waits for. */
export const closings = {
  'ci-running': () => waiting({ standing: { kind: 'ci-running', at: minutesAgo(3) } }),
  'ci-failed': () => waiting({ standing: { kind: 'ci-failed', at: minutesAgo(1) } }),
  'files-changed': () => waiting({ standing: { kind: 'files-changed', at: minutesAgo(1) } }),
  cancelling: () => waiting({ cancelling: true }),
  /** Closed, and SpecFlow goes on by itself. */
  worktree: () => waiting({ step: 'worktree', closedAt: minutesAgo(1) }),
  /** Closed, and the local `main` cannot follow. */
  'main-behind': () =>
    waiting({
      step: 'local-branch',
      closedAt: minutesAgo(12),
      standing: { kind: 'main-not-level', reason: 'own-commits', count: 2, at: minutesAgo(12) },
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
