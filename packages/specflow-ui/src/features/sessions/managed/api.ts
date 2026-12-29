import { isHttpClientError, type HttpRequestClient } from '@nevo/http-client';
import {
  PROVIDER_DISCOVERY_BUDGET_MS,
  SessionErrorCodes,
  sessionValidators,
  type SessionErrorCode,
  type CreateSession,
  type StartTurn,
  type RespondInteraction,
  type SessionSnapshot,
  type HistoryPage,
  type ContentRef,
  type ContentPage,
  type SessionChange,
  type WorkPage,
  type ActionPage,
  type ProviderDescriptor,
  type ProviderCatalogueContext,
  type ProviderLimitCheck,
  type ProviderLimits,
  type ProviderLimitsQuery,
  type CreateSessionResult,
  type StartTurnResult,
  type CancelTurnResult,
  type RespondInteractionResult,
  type ReconcileTurnResult,
  type TelemetrySnapshot,
  type RefreshTelemetry,
  type RefreshTelemetryReceipt,
  type RenameSession,
  type ArchiveSession,
  type SelectSessionMode,
  type SessionCommandResult,
} from '@nevo/specflow-contracts/sessions';
import type {
  WorkspaceFileContent,
  WorkspaceFileErrorCode,
} from '@nevo/specflow-contracts/workspaces';
import type { AgentUnavailableOption } from '@nevo/specflow-contracts/workflow';
import { createSessionArtifactsApi, type SessionArtifactsApi } from './artifacts/api';
import {
  createApiTransport,
  isApiError,
  readServerCode,
  readServerReason,
  type ErrorCodeTable,
} from '../../../api';

/**
 * The catalogue read may re-run a bounded provider discovery (`PROVIDER_DISCOVERY_BUDGET_MS`), far
 * longer than the default read deadline on a cold machine; the margin covers the transport and a
 * busy Runtime, so a slow first load is never shown as "Unable to load the configuration".
 */
export const providerCatalogueTimeoutMs = PROVIDER_DISCOVERY_BUDGET_MS + 10_000;

/** A check waits for the provider's own answer, which may take longer than an ordinary command. */
const providerLimitCheckTimeoutMs = 30_000;

/**
 * A telemetry read: the snapshot with its entity tag, or `not-modified` when the snapshot the
 * caller revalidated (`etag`) is still current.
 */
export type TelemetryRead =
  | { readonly kind: 'snapshot'; readonly snapshot: TelemetrySnapshot; readonly etag?: string }
  | { readonly kind: 'not-modified' };

export interface ManagedSessionsApi {
  /**
   * The provider catalogue for one start (`GET /api/session-providers`): `{specId}` for a Session
   * started in that Specification, `{sessionId}` for that Session's composer, `{}` for a
   * standalone Session of the project. The Runtime authorizes it by that start.
   */
  providers(
    context: ProviderCatalogueContext,
    signal?: AbortSignal,
  ): Promise<{ items: ProviderDescriptor[] }>;
  /**
   * The enabled providers' shared account limits for the same start, without a Session
   * (`GET /api/session-providers/limits`): `{specId}` for a Session started in that Specification,
   * `{}` for a standalone start. Values the caller may not see come back as `NOT_AUTHORIZED`.
   */
  providerLimits(query: ProviderLimitsQuery, signal?: AbortSignal): Promise<ProviderLimits>;
  /**
   * `POST /api/session-providers/:id/limits/check` and `/allow`: asks the provider for its limits
   * again, or allows starts in spite of a used-up one.
   */
  checkProviderLimit(
    providerId: string,
    action: 'check' | 'allow',
    query: ProviderLimitsQuery,
  ): Promise<ProviderLimitCheck>;
  /**
   * `POST /api/session-providers/:id/limits/withdraw` (204, no body): takes back the permission given
   * at `allowedAt`. One that is gone already changes nothing, and a newer one stays.
   */
  withdrawProviderLimitPermission(
    providerId: string,
    allowedAt: string,
    query: ProviderLimitsQuery,
  ): Promise<void>;
  create(input: CreateSession): Promise<CreateSessionResult>;
  snapshot(sessionId: string, signal?: AbortSignal): Promise<SessionSnapshot>;
  history(sessionId: string, before: string, signal?: AbortSignal): Promise<HistoryPage>;
  work(sessionId: string, turnId: string, before?: string, signal?: AbortSignal): Promise<WorkPage>;
  actions(
    sessionId: string,
    workId: string,
    before?: string,
    signal?: AbortSignal,
  ): Promise<ActionPage>;
  content(
    sessionId: string,
    ref: ContentRef,
    offset: number,
    signal?: AbortSignal,
  ): Promise<ContentPage>;
  workspaceFile?(
    sessionId: string,
    filePath: string,
    signal?: AbortSignal,
  ): Promise<WorkspaceFileContent>;
  workspaceFileRawUrl?(sessionId: string, filePath: string, download?: boolean): string;
  /** An acknowledgement of the wrong shape is an outcome-unknown error, not a success. */
  /** `GET .../telemetry`, revalidating `etag` when given (304 keeps the caller's snapshot). */
  telemetry(sessionId: string, etag?: string, signal?: AbortSignal): Promise<TelemetryRead>;
  /** `POST .../telemetry/refresh`: asks for a new native reading of `input.groups`. */
  refreshTelemetry(sessionId: string, input: RefreshTelemetry): Promise<RefreshTelemetryReceipt>;
  /** Absent where nothing serves artifacts: no section, and a reference in an answer names it. */
  artifacts?: SessionArtifactsApi;
  start(sessionId: string, input: StartTurn): Promise<StartTurnResult>;
  cancel(sessionId: string, turnId: string, requestId: string): Promise<CancelTurnResult>;
  /**
   * Asks the Runtime to settle a Turn whose outcome is unknown from its positive evidence. Reuse
   * `requestId` when retrying the same request.
   */
  reconcile(sessionId: string, turnId: string, requestId: string): Promise<ReconcileTurnResult>;
  respond(
    sessionId: string,
    interactionId: string,
    input: RespondInteraction,
  ): Promise<RespondInteractionResult>;
  /** `POST .../rename`; reuse `input.requestId` when retrying an unconfirmed rename. */
  rename(sessionId: string, input: RenameSession): Promise<SessionCommandResult>;
  /** Persists the provider mode used by subsequent Turns in this Session. */
  selectMode(sessionId: string, input: SelectSessionMode): Promise<SessionCommandResult>;
  /** `POST .../archive`; reuse `input.requestId` when retrying an unconfirmed archive. */
  archive(sessionId: string, input: ArchiveSession): Promise<SessionCommandResult>;
  /** `POST .../unarchive`; reuse `input.requestId` when retrying an unconfirmed unarchive. */
  unarchive(sessionId: string, input: ArchiveSession): Promise<SessionCommandResult>;
  /**
   * `DELETE /api/sessions/:id` (204, no body). A retry after an unconfirmed attempt repeats it; a
   * 404 `SESSION_NOT_FOUND` for a delete this view sent means it is done.
   */
  delete(sessionId: string): Promise<void>;
  /** The Session's changes after `after`; `undefined` starts from now. */
  watch(
    sessionId: string,
    after: number | undefined,
    signal: AbortSignal,
    onReconnect: () => void,
    /** The stream is open (again): what changes from here on arrives on it. */
    onConnected?: () => void,
  ): AsyncIterable<SessionChange | undefined>;
}
/**
 * The Runtime's journal needs recovery for this Session: whether the command was applied is not
 * known, so it is kept for a replay with the same `requestId` (a plain 409 would read as a
 * definite refusal).
 */
export const sessionErrorCodes: ErrorCodeTable = {
  SESSION_RECOVERY_REQUIRED: { kind: 'recovery-required', outcome: 'unknown' },
  // A provider that starts no agent now refuses before anything is written. The same code without
  // that reason may also come from a provider that failed later: it stays unknown.
  PROVIDER_UNAVAILABLE: { kind: 'unavailable', refusedReasons: ['agent-unavailable'] },
};
/**
 * The Session error code of a failed call: from the classified `ApiError`, or from the body of a
 * raw HTTP failure (the event stream is not wrapped by the API transport).
 */
export function sessionErrorCode(error: unknown): SessionErrorCode | undefined {
  const code = isApiError(error)
    ? error.code
    : isHttpClientError(error)
      ? readServerCode(error.data)
      : undefined;

  return (SessionErrorCodes as readonly string[]).includes(code ?? '')
    ? (code as SessionErrorCode)
    : undefined;
}

/** The `details.reason` of a refused call, when its body names one. */
export function refusalReason(error: unknown): string | undefined {
  const source = isApiError(error) ? error.cause : error;

  return isHttpClientError(source) ? readServerReason(source.data) : undefined;
}

/** Why the agent cannot continue its attempt, when the refusal of a message says it (`details.agent`). */
export function refusedAgent(error: unknown): AgentUnavailableOption | undefined {
  const source = isApiError(error) ? error.cause : error;
  const body = isHttpClientError(source)
    ? (source.data as { readonly details?: { readonly agent?: AgentUnavailableOption } } | null)
    : undefined;

  return body?.details?.agent;
}

/** Whether the Runtime refused a start because its agent is held now: nothing was started. */
export function agentUnavailable(error: unknown): boolean {
  return (
    sessionErrorCode(error) === 'PROVIDER_UNAVAILABLE' &&
    refusalReason(error) === 'agent-unavailable'
  );
}

export type { WorkspaceFileContent, WorkspaceFileErrorCode };

export function createManagedSessionsApi(http: HttpRequestClient): ManagedSessionsApi {
  const read = createApiTransport(http, { operation: 'sessions', codes: sessionErrorCodes });
  const path = (id: string) => '/api/sessions/' + encodeURIComponent(id);

  return {
    providers: (context, signal) =>
      read.get('/api/session-providers', {
        signal,
        timeoutMs: providerCatalogueTimeoutMs,
        params: context,
        isValid: sessionValidators.providers,
      }),
    providerLimits: (query, signal) =>
      read.get('/api/session-providers/limits', {
        signal,
        params: query,
        isValid: sessionValidators.providerLimits,
      }),
    checkProviderLimit: (providerId, action, query) =>
      read.post(
        `/api/session-providers/${encodeURIComponent(providerId)}/limits/${action}`,
        undefined,
        {
          params: query,
          timeoutMs: providerLimitCheckTimeoutMs,
          isValid: sessionValidators.providerLimitCheck,
        },
      ),
    async withdrawProviderLimitPermission(providerId, allowedAt, query) {
      await read.post(
        `/api/session-providers/${encodeURIComponent(providerId)}/limits/withdraw`,
        { allowedAt },
        { params: query },
      );
    },
    create: (input) =>
      read.post('/api/sessions', input, { isValid: sessionValidators.createResult }),
    snapshot: (id, signal) => read.get(path(id), { signal, isValid: sessionValidators.snapshot }),
    history: (id, before, signal) =>
      read.get(path(id) + '/history', {
        signal,
        params: { before },
        isValid: sessionValidators.history,
      }),
    work: (id, turn, before, signal) =>
      read.get(path(id) + '/turns/' + encodeURIComponent(turn) + '/work', {
        signal,
        params: before ? { before } : {},
        isValid: sessionValidators.work,
      }),
    actions: (id, work, before, signal) =>
      read.get(path(id) + '/work/' + encodeURIComponent(work) + '/actions', {
        signal,
        params: before ? { before } : {},
        isValid: sessionValidators.actions,
      }),
    content: (id, ref, offset, signal) =>
      read.get(path(id) + '/content/' + encodeURIComponent(ref.contentId), {
        signal,
        params: { revision: ref.revision, offset },
        isValid: sessionValidators.content,
      }),
    workspaceFile: (id, filePath, signal) =>
      read.get(path(id) + '/workspace/file', {
        signal,
        params: { path: filePath },
      }),
    workspaceFileRawUrl: (id, filePath, download = false) =>
      `${path(id)}/workspace/file/raw?path=${encodeURIComponent(filePath)}${download ? '&download=true' : ''}`,
    async telemetry(id, etag, signal) {
      const response = await read.getResponse<TelemetrySnapshot>(path(id) + '/telemetry', {
        signal,
        responseHeaders: ['etag'],
        ...(etag ? { headers: { 'If-None-Match': etag } } : {}),
        isValid: sessionValidators.telemetry,
      });
      if (response.status === 304 || !response.data) {
        return { kind: 'not-modified' };
      }

      const received = response.headers.etag;

      return {
        kind: 'snapshot',
        snapshot: response.data,
        ...(received ? { etag: received } : {}),
      };
    },
    refreshTelemetry: (id, input) =>
      read.post(path(id) + '/telemetry/refresh', input, {
        isValid: sessionValidators.refreshTelemetryReceipt,
      }),
    artifacts: createSessionArtifactsApi(read),
    start: (id, input) =>
      read.post(path(id) + '/turns', input, { isValid: sessionValidators.startResult }),
    cancel: (id, turn, requestId) =>
      read.post(
        path(id) + '/turns/' + encodeURIComponent(turn) + '/cancel',
        { requestId },
        { isValid: sessionValidators.cancelResult },
      ),
    reconcile: (id, turn, requestId) =>
      read.post(
        path(id) + '/turns/' + encodeURIComponent(turn) + '/reconcile',
        { requestId },
        { isValid: sessionValidators.reconcileResult },
      ),
    respond: (id, interaction, input) =>
      read.post(path(id) + '/interactions/' + encodeURIComponent(interaction) + '/respond', input, {
        isValid: sessionValidators.respondResult,
      }),
    rename: (id, input) =>
      read.post(path(id) + '/rename', input, { isValid: sessionValidators.sessionCommandResult }),
    selectMode: (id, input) =>
      read.post(path(id) + '/mode', input, { isValid: sessionValidators.sessionCommandResult }),
    archive: (id, input) =>
      read.post(path(id) + '/archive', input, { isValid: sessionValidators.sessionCommandResult }),
    unarchive: (id, input) =>
      read.post(path(id) + '/unarchive', input, {
        isValid: sessionValidators.sessionCommandResult,
      }),
    async delete(id) {
      await read.delete(path(id));
    },
    async *watch(id, after, signal, onReconnect, onConnected) {
      const stream = http.sse(path(id) + '/events', {
        signal,
        ...(after !== undefined ? { lastEventId: String(after) } : {}),
        onReconnecting: onReconnect,
        ...(onConnected ? { onConnected } : {}),
      });
      try {
        for await (const frame of stream) {
          if (frame.type === 'resync-required') {
            yield undefined;

            return;
          }

          if (frame.type !== 'session-change') {
            continue;
          }

          const value: unknown = JSON.parse(frame.data);
          if (!sessionValidators.event(value)) {
            throw new Error('Invalid Session event.');
          }

          const event = value;
          if (String(event.eventSeq) !== frame.id) {
            throw new Error('Session event cursor mismatch.');
          }

          yield event;
        }
      } finally {
        stream.close();
      }
    },
  };
}
