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
  RepositoryBranchUpdate,
  RepositoryBranchUpdateRequest,
  RepositoryBranchUpdateResult,
  ReviewedFile,
} from '@nevo/specflow-contracts/specs';
import { isApiError, isReplacedRepository, type ApiTransport } from '../../../api';
import { branchPath, type BranchRef, type NamedBranch } from '../read-model';

export type {
  BranchCommitPage,
  BranchCommitRange,
  BranchComparison,
  BranchUpdateAbortReport,
  BranchUpdateResolverResult,
  RepositoryBranchUpdate,
  RepositoryBranchUpdateRequest,
  RepositoryBranchUpdateResult,
};
export type BranchUpdateResult = BranchUpdateResultView;
export type BranchCommit = BranchCommitPage['commits'][number];

/** The owner's choice for Continue: paths outside the conflicts included, conflicts kept as is. */
export interface ContinueChoice {
  readonly include: readonly string[];
  readonly accept: readonly string[];
}

/**
 * Update a Specification branch from its integration branch (#264, `/api/specs/:specId/branch…`), and
 * what of it a branch by its name has too (`/api/repository/branch…`).
 */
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
  /** What a merge of the integration branch would bring into a branch by its name. */
  statusByName(branch: NamedBranch, signal?: AbortSignal): Promise<RepositoryBranchUpdate>;
  /** Merges it, or changes nothing: with conflicts there is no merge to continue or to abort. */
  updateByName(
    branch: NamedBranch,
    input: RepositoryBranchUpdateRequest,
  ): Promise<RepositoryBranchUpdateResult>;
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
    ref: BranchRef,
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
  comparison(ref: BranchRef, signal?: AbortSignal): Promise<BranchComparison>;
}

export const branchUpdateReadOperation = 'specs.branchUpdate';

export function createRuntimeBranchUpdateApi(transport: ApiTransport): BranchUpdateApi {
  const base = (ref: BranchRef, rest?: string, query?: readonly string[]) =>
    branchPath(ref, 'branch-update', rest, query);
  const operation = (
    specId: string,
    operationId: string,
    rest: string,
    query?: readonly string[],
  ) => base(specId, `/${encodeURIComponent(operationId)}${rest}`, query);
  const command = { operation: 'specs.branchUpdate.command' };

  return {
    status: (specId, signal, from) =>
      transport.get(base(specId, '', from ? [`from=${from}`] : []), { signal }),
    statusByName: (branch, signal) => transport.get(base(branch), { signal }),
    updateByName: (branch, input) => transport.post(base(branch), input, command),
    update: (specId, input) => transport.post(base(specId), input, command),
    stage: (specId, operationId, signal) =>
      transport.get(operation(specId, operationId, '/stage'), { signal }),
    readiness: (specId, operationId, choice, signal) => {
      const query = [
        ...choice.include.map((path) => `include=${encodeURIComponent(path)}`),
        ...choice.accept.map((path) => `accept=${encodeURIComponent(path)}`),
      ];

      return transport.get(operation(specId, operationId, '/readiness', query), { signal });
    },
    continue: (specId, operationId, input) =>
      transport.post(operation(specId, operationId, '/continue'), input, command),
    abort: (specId, operationId, input) =>
      transport.post(operation(specId, operationId, '/abort'), input, command),
    recover: (specId, operationId) =>
      transport.post(operation(specId, operationId, '/recover'), {}, command),
    resolver: (specId, operationId, input) =>
      transport.post(operation(specId, operationId, '/resolver'), input, command),
    stopAndAbort: (specId, operationId, input) =>
      transport.post(operation(specId, operationId, '/stop-and-abort'), input, command),
    commits: (ref, input, signal) =>
      transport.get(
        branchPath(ref, 'branch', '/commits', [
          `range=${input.range}`,
          ...(input.q ? [`q=${encodeURIComponent(input.q)}`] : []),
          ...(input.cursor !== undefined ? [`cursor=${encodeURIComponent(input.cursor)}`] : []),
          ...(input.limit !== undefined ? [`limit=${String(input.limit)}`] : []),
        ]),
        { signal, operation: 'specs.branchCommits' },
      ),
    comparison: (ref, signal) =>
      transport.get(branchPath(ref, 'branch', '/comparison'), {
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
