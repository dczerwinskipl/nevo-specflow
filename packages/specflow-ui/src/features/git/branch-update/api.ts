import { isHttpClientError } from '@nevo/http-client';
import type { TFunction } from 'i18next';
import type {
  BranchCommitPage,
  BranchCommitRange,
  BranchComparison,
  BranchUpdateAbortReport,
  BranchUpdateErrorBody,
  BranchUpdateFrom,
  BranchUpdateOperation,
  BranchUpdateProgress,
  BranchUpdateResolverRequest,
  BranchUpdateResolverResult,
  BranchUpdateResultView,
  BranchUpdateStatusView,
  ContinueReadiness,
  TakenBackChoice,
  ReviewedFile,
} from '@nevo/specflow-contracts/specs';
import { isApiError, isReplacedRepository, type ApiTransport } from '../../../api';

export type {
  BranchCommitPage,
  BranchCommitRange,
  BranchComparison,
  BranchUpdateAbortReport,
  BranchUpdateResolverResult,
};
export type BranchUpdateResult = BranchUpdateResultView;
export type BranchCommit = BranchCommitPage['commits'][number];

/** The owner's choice for Continue: paths outside the conflicts included, conflicts kept as is. */
export interface ContinueChoice {
  readonly include: readonly string[];
  readonly accept: readonly string[];
}

/** Update a Specification branch from its integration branch (#264, `/api/specs/:specId/branch…`). */
export interface BranchUpdateApi {
  /**
   * `from`: what the preview would merge, the integration branch unless it says `upstream` (the
   * branch of the same name on the remote). An open update is returned whatever it merges.
   */
  status(
    specId: string,
    signal?: AbortSignal,
    from?: BranchUpdateFrom,
  ): Promise<BranchUpdateStatusView>;
  update(
    specId: string,
    input: {
      readonly operationId: string;
      readonly base: 'git' | 'start-point';
      readonly from?: BranchUpdateFrom;
      readonly previewFingerprint: string;
      readonly confirmConsequences?: boolean;
      readonly confirmStartPointIntegrated?: string;
      readonly takenBack?: TakenBackChoice;
    },
  ): Promise<BranchUpdateResult>;
  /** Where one update is, without reading the branch. Absent `stage`: it is not reserved (yet). */
  stage(specId: string, operationId: string, signal?: AbortSignal): Promise<BranchUpdateProgress>;
  readiness(
    specId: string,
    operationId: string,
    choice: ContinueChoice,
    signal?: AbortSignal,
  ): Promise<ContinueReadiness>;
  continue(
    specId: string,
    operationId: string,
    input: {
      readonly reviewFingerprint: string;
      readonly include: readonly string[];
      readonly acceptedAsIs: readonly string[];
      readonly reviewed: readonly ReviewedFile[];
    },
  ): Promise<BranchUpdateOperation>;
  abort(
    specId: string,
    operationId: string,
    input: { readonly confirmDestructive: boolean },
  ): Promise<BranchUpdateAbortReport>;
  recover(specId: string, operationId: string): Promise<BranchUpdateOperation>;
  resolver(
    specId: string,
    operationId: string,
    input: BranchUpdateResolverRequest,
  ): Promise<BranchUpdateResolverResult>;
  stopAndAbort(
    specId: string,
    operationId: string,
    input: { readonly requestId: string; readonly confirmDestructive: boolean },
  ): Promise<BranchUpdateAbortReport>;
  commits(
    specId: string,
    input: {
      readonly range: BranchCommitRange;
      /** Only the commits with this text; `total` counts them alone. */
      readonly q?: string;
      readonly cursor?: string;
      readonly limit?: number;
    },
    signal?: AbortSignal,
  ): Promise<BranchCommitPage>;
  /** What the branch has that the integration branch does not: by history, and by content. */
  comparison(specId: string, signal?: AbortSignal): Promise<BranchComparison>;
}

export const branchUpdateReadOperation = 'specs.branchUpdate';

export function createRuntimeBranchUpdateApi(transport: ApiTransport): BranchUpdateApi {
  const spec = (specId: string) => `/api/specs/${encodeURIComponent(specId)}`;
  const base = (specId: string) => `${spec(specId)}/branch-update`;
  const operation = (specId: string, operationId: string) =>
    `${base(specId)}/${encodeURIComponent(operationId)}`;
  const command = { operation: 'specs.branchUpdate.command' };

  return {
    status: (specId, signal, from) =>
      transport.get(base(specId) + (from ? `?from=${from}` : ''), { signal }),
    update: (specId, input) => transport.post(base(specId), input, command),
    stage: (specId, operationId, signal) =>
      transport.get(`${operation(specId, operationId)}/stage`, { signal }),
    readiness: (specId, operationId, choice, signal) => {
      const query = [
        ...choice.include.map((path) => `include=${encodeURIComponent(path)}`),
        ...choice.accept.map((path) => `accept=${encodeURIComponent(path)}`),
      ];

      return transport.get(
        `${operation(specId, operationId)}/readiness` +
          (query.length > 0 ? '?' + query.join('&') : ''),
        { signal },
      );
    },
    continue: (specId, operationId, input) =>
      transport.post(`${operation(specId, operationId)}/continue`, input, command),
    abort: (specId, operationId, input) =>
      transport.post(`${operation(specId, operationId)}/abort`, input, command),
    recover: (specId, operationId) =>
      transport.post(`${operation(specId, operationId)}/recover`, {}, command),
    resolver: (specId, operationId, input) =>
      transport.post(`${operation(specId, operationId)}/resolver`, input, command),
    stopAndAbort: (specId, operationId, input) =>
      transport.post(`${operation(specId, operationId)}/stop-and-abort`, input, command),
    commits: (specId, input, signal) =>
      transport.get(
        `${spec(specId)}/branch/commits?range=${input.range}` +
          (input.q ? `&q=${encodeURIComponent(input.q)}` : '') +
          (input.cursor !== undefined ? `&cursor=${encodeURIComponent(input.cursor)}` : '') +
          (input.limit !== undefined ? `&limit=${String(input.limit)}` : ''),
        { signal, operation: 'specs.branchCommits' },
      ),
    comparison: (specId, signal) =>
      transport.get(`${spec(specId)}/branch/comparison`, {
        signal,
        operation: 'specs.branchComparison',
        // Of a large finished branch Git compares every merged change: tens of seconds.
        timeoutMs: 90_000,
      }),
  };
}

/** The refusal body of a branch update request (`code`, `message`, `reason`, details), if any. */
export function branchUpdateRefusal(error: unknown): BranchUpdateErrorBody | undefined {
  if (!isApiError(error) || !isHttpClientError(error.cause)) {
    return undefined;
  }

  const data: unknown = error.cause.data;

  return typeof data === 'object' && data !== null && 'code' in data
    ? (data as BranchUpdateErrorBody)
    : undefined;
}

/**
 * What a refusal without a state of its own says: the Runtime's sentence, except for a cause the
 * whole app has its own words for. Undefined when the Runtime did not say why.
 */
export function branchUpdateRefusalText(error: unknown, t: TFunction): string | undefined {
  if (isReplacedRepository(error)) {
    return t('unreadable.replaced.description');
  }

  const body = branchUpdateRefusal(error);

  return body?.message ?? body?.error;
}
