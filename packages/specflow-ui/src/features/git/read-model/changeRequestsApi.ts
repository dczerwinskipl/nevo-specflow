import type {
  ChangeRequestCreationProgress,
  ChangeRequestDetails,
  ChangeRequestOverview,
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
import { branchPath, type BranchRef } from './branchRef';

/** The pull requests of a branch on the project's Git host (ADR 0046, ADR 0048). */
export interface ChangeRequestsApi {
  /** A host that cannot be read answers too, with `failure` and what was read before. */
  list(ref: BranchRef, signal?: AbortSignal): Promise<SpecChangeRequests>;
  /** One of them with its checks. */
  details(ref: BranchRef, number: number, signal?: AbortSignal): Promise<ChangeRequestDetails>;
  /** The one each active Specification is about, if it has any, in one read of the host. */
  current(signal?: AbortSignal): Promise<ChangeRequestOverview>;
  /** What a new one starts with. */
  form(specId: string, signal?: AbortSignal): Promise<NewChangeRequest>;
  /** Pushes the branch when the request allows it, and creates one. Safe to repeat. */
  create(specId: string, input: CreateChangeRequestRequest): Promise<CreateChangeRequestResult>;
  /** What the creation `operationId` does now; `unknown` for one the Runtime does not run. */
  creationStage(
    specId: string,
    operationId: string,
    signal?: AbortSignal,
  ): Promise<ChangeRequestCreationProgress>;
  /** The text of the commit that a squash of one would make. */
  squashMessage(specId: string, number: number, signal?: AbortSignal): Promise<SquashMessage>;
  /** Ends a draft. */
  markReady(specId: string, number: number): Promise<ReadyChangeRequestResult>;
  /** Merges what the user saw; a refusal of the host is an answer. The same request is safe to repeat. */
  merge(
    specId: string,
    number: number,
    input: MergeChangeRequestRequest,
  ): Promise<MergeChangeRequestResult>;
}

export const changeRequestsReadOperation = 'git.change-requests';

/** A push with its hook comes first, and the push has its own long limit in the Runtime. */
const CREATE_TIMEOUT_MS = 10 * 60_000;
const READY_TIMEOUT_MS = 60_000;
/** The Runtime watches a merge for two minutes and then fetches the remote. */
const MERGE_TIMEOUT_MS = 3 * 60_000;

export function createRuntimeChangeRequestsApi(transport: ApiTransport): ChangeRequestsApi {
  const path = (ref: BranchRef, rest?: string) => branchPath(ref, 'change-requests', rest);

  return {
    list: (ref, signal) => transport.get(path(ref), { signal }),
    details: (ref, number, signal) => transport.get(path(ref, `/${number}`), { signal }),
    current: (signal) => transport.get('/api/change-requests', { signal }),
    form: (specId, signal) => transport.get(path(specId, '/new'), { signal }),
    squashMessage: (specId, number, signal) =>
      transport.get(path(specId, `/${number}/squash-message`), { signal }),
    create: (specId, input) =>
      transport.post(path(specId), input, {
        operation: 'git.change-requests.create',
        timeoutMs: CREATE_TIMEOUT_MS,
      }),
    creationStage: (specId, operationId, signal) =>
      transport.get(path(specId, `/new/${encodeURIComponent(operationId)}/stage`), { signal }),
    markReady: (specId, number) =>
      transport.post(path(specId, `/${number}/ready`), undefined, {
        operation: 'git.change-requests.ready',
        timeoutMs: READY_TIMEOUT_MS,
      }),
    merge: (specId, number, input) =>
      transport.post(path(specId, `/${number}/merge`), input, {
        operation: 'git.change-requests.merge',
        timeoutMs: MERGE_TIMEOUT_MS,
      }),
  };
}
