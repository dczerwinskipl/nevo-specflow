import type {
  ChangeRequestCreationProgress,
  ChangeRequestDetails,
  ChangeRequestOverview,
  CloseChangeRequestRequest,
  CloseChangeRequestResult,
  CreateChangeRequestRequest,
  CreateChangeRequestResult,
  MergeChangeRequestRequest,
  MergeChangeRequestResult,
  NewChangeRequest,
  ReadyChangeRequestResult,
  SpecChangeRequests,
  SquashMessage,
} from '@nevo/specflow-contracts/specs';
import type { ApiTransport } from '../../../api';
import { branchPath, type BranchRef, type NamedBranch } from './branchRef';

/** The pull requests of a branch on the project's Git host (ADR 0046, ADR 0048). */
export interface ChangeRequestsApi {
  /** A host that cannot be read answers too, with `failure` and what was read before. */
  list(ref: BranchRef, signal?: AbortSignal): Promise<SpecChangeRequests>;
  /** One of them with its checks. */
  details(ref: BranchRef, number: number, signal?: AbortSignal): Promise<ChangeRequestDetails>;
  /** The one each active Specification is about, if it has any, in one read of the host. */
  current(signal?: AbortSignal): Promise<ChangeRequestOverview>;
  /** What a new one starts with. */
  form(ref: BranchRef, signal?: AbortSignal): Promise<NewChangeRequest>;
  /** Pushes the branch when the request allows it, and creates one. Safe to repeat. */
  create(ref: BranchRef, input: CreateChangeRequestRequest): Promise<CreateChangeRequestResult>;
  /** What the creation `operationId` does now; `unknown` for one the Runtime does not run. */
  creationStage(
    ref: BranchRef,
    operationId: string,
    signal?: AbortSignal,
  ): Promise<ChangeRequestCreationProgress>;
  /** The text of the commit that a squash of one would make. */
  squashMessage(ref: BranchRef, number: number, signal?: AbortSignal): Promise<SquashMessage>;
  /** Ends a draft. */
  markReady(ref: BranchRef, number: number): Promise<ReadyChangeRequestResult>;
  /** Merges what the user saw; a refusal of the host is an answer. The same request is safe to repeat. */
  merge(
    ref: BranchRef,
    number: number,
    input: MergeChangeRequestRequest,
  ): Promise<MergeChangeRequestResult>;
  /** Closes one without a merge, when the integration branch has all of its work. */
  close(
    branch: NamedBranch,
    number: number,
    input: CloseChangeRequestRequest,
  ): Promise<CloseChangeRequestResult>;
}

export const changeRequestsReadOperation = 'git.change-requests';

/** A push with its hook comes first, and the push has its own long limit in the Runtime. */
const CREATE_TIMEOUT_MS = 10 * 60_000;
const READY_TIMEOUT_MS = 60_000;
/** The Runtime fetches the remote and asks the host twice before it closes one. */
const CLOSE_TIMEOUT_MS = 3 * 60_000;
/** The Runtime watches a merge for two minutes and then fetches the remote. */
const MERGE_TIMEOUT_MS = 3 * 60_000;

export function createRuntimeChangeRequestsApi(transport: ApiTransport): ChangeRequestsApi {
  const path = (ref: BranchRef, rest?: string) => branchPath(ref, 'change-requests', rest);

  return {
    list: (ref, signal) => transport.get(path(ref), { signal }),
    details: (ref, number, signal) => transport.get(path(ref, `/${number}`), { signal }),
    current: (signal) => transport.get('/api/change-requests', { signal }),
    form: (ref, signal) => transport.get(path(ref, '/new'), { signal }),
    squashMessage: (ref, number, signal) =>
      transport.get(path(ref, `/${number}/squash-message`), { signal }),
    create: (ref, input) =>
      transport.post(path(ref), input, {
        operation: 'git.change-requests.create',
        timeoutMs: CREATE_TIMEOUT_MS,
      }),
    creationStage: (ref, operationId, signal) =>
      transport.get(path(ref, `/new/${encodeURIComponent(operationId)}/stage`), { signal }),
    markReady: (ref, number) =>
      transport.post(path(ref, `/${number}/ready`), undefined, {
        operation: 'git.change-requests.ready',
        timeoutMs: READY_TIMEOUT_MS,
      }),
    merge: (ref, number, input) =>
      transport.post(path(ref, `/${number}/merge`), input, {
        operation: 'git.change-requests.merge',
        timeoutMs: MERGE_TIMEOUT_MS,
      }),
    close: (branch, number, input) =>
      transport.post(path(branch, `/${number}/close`), input, {
        operation: 'git.change-requests.close',
        timeoutMs: CLOSE_TIMEOUT_MS,
      }),
  };
}
