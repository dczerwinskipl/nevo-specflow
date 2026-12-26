import {
  SessionListLimits,
  type AgentStepOrigin,
  type SessionInfo,
} from '@nevo/specflow-contracts/sessions';
import type { RequestAuthorization } from '../../auth';
import {
  SessionError,
  canStartSession,
  listedSession,
  type SessionListPosition,
  type SessionListRow,
  type SessionListScan,
  type SessionCoordinator,
  type SessionScopeIdentity,
  type StoredListSummary,
  type SessionsRuntime,
} from '../../sessions';
import type { ProjectIdSource } from '../../specs';

/** At most this many associated Sessions; `hasMore` reports the rest (D12). */
export const WORKSPACE_SESSION_LIMIT = 100;

type Status =
  'active' | 'attention' | 'quiet' | 'authenticationRequired' | 'unavailable' | 'unknown';
interface WorkspaceSessionItem {
  id: string;
  title?: string;
  taskIds: string[];
  status: Status;
  providerId: string;
  providerTitle?: string;
  modelId?: string;
  modelTitle?: string;
  effort?: string;
  providerModeTitle?: string;
  updatedAt: string;
  lastActivityAt: string;
  agentStep?: AgentStepOrigin;
}
export type StartSessionReason = 'sessions_disabled' | 'forbidden' | 'no_provider';

/** The title a Session is shown with, from its stored one (see `agentSteps`). */
type SessionTitleOf = (sessionId: string, stored: string | undefined) => string | undefined;

/** Effective Session readiness only; an Engine attempt never colours a Session row. */
export function workspaceSessionStatus(readiness: SessionInfo['readiness']): Status {
  switch (readiness) {
    case 'busy':
      return 'active';
    case 'requiresAttention':
      return 'attention';
    case 'ready':
      return 'quiet';
    case 'authenticationRequired':
      return 'authenticationRequired';
    case 'unavailable':
      return 'unavailable';
    case 'unknown':
      return 'unknown';
  }
}

/** The attention item of each Session that waits for the person's input, in row order. */
export function sessionAttentionOf(
  items: readonly Pick<WorkspaceSessionItem, 'id' | 'title' | 'status'>[],
) {
  return items
    .filter((item) => item.status === 'attention')
    .map((item) => ({
      id: `session-attention.${item.id}`,
      kind: 'session' as const,
      title: item.title ?? 'Session',
      reason: 'The session waits for your input.',
      targetId: item.id,
      priority: 'high' as const,
      code: 'session-input',
      actor: 'owner' as const,
      action: 'answer-session' as const,
    }));
}

/**
 * Every non-archived Session of the Specification that waits for the person's input, also those
 * beyond the section's rows: the index is scanned page by page, pre-filtered by its stored
 * readiness (an effective `requiresAttention` is always the stored one) or `asking`, then each
 * effective readiness is read from its summary, like a row's. In the section's order (most recent
 * activity first).
 */
async function waitingSessions(
  coordinator: SessionCoordinator,
  specId: string,
  titleOf: SessionTitleOf,
  asking: ReadonlyMap<string, string>,
): Promise<{ readonly row: SessionListRow; readonly title?: string }[]> {
  const candidates: SessionListRow[] = [];
  let after: SessionListPosition | undefined;
  for (;;) {
    const page = await coordinator.store.call<SessionListScan>({
      op: 'list',
      filter: { specId, archived: 'exclude' },
      order: 'activity',
      ...(after !== undefined ? { after } : {}),
      scanBudget: SessionListLimits.scanBudget,
    });
    candidates.push(
      ...page.rows.filter(
        (row) => row.readiness === 'requiresAttention' || asking.has(row.sessionId),
      ),
    );
    const last = page.rows.at(-1);
    if (!page.hasMore || !last) {
      break;
    }

    after = { createdSeq: last.createdSeq, activityAt: last.activityAt };
  }

  const waiting = new Map<string, string | undefined>();
  for (let start = 0; start < candidates.length; start += SessionListLimits.maxLimit) {
    const batch = candidates.slice(start, start + SessionListLimits.maxLimit);
    for (const summary of await coordinator.store.call<StoredListSummary[]>({
      op: 'summaries',
      sessionIds: batch.map((row) => row.sessionId),
    })) {
      const listed = listedSession(summary, coordinator.provider);
      if (
        workspaceSessionStatus(listed.readiness) === 'attention' ||
        asking.has(summary.sessionId)
      ) {
        waiting.set(summary.sessionId, titleOf(summary.sessionId, listed.title));
      }
    }
  }

  return candidates.flatMap((row) => {
    if (!waiting.has(row.sessionId)) {
      return [];
    }

    const title = waiting.get(row.sessionId);

    return [{ row, ...(title ? { title } : {}) }];
  });
}

interface SessionStart {
  sessionId: string;
  title?: string;
  createdAt: string;
}

/**
 * The "Session started" events of the activity history: the 100 newest non-archived Sessions by
 * creation, whatever their activity. When the section holds every Session (`all`), they are its
 * rows; otherwise a second scan in creation order reads them, decoding only the Sessions the
 * section did not (`read`).
 */
async function sessionStartsOf(
  coordinator: SessionCoordinator,
  specId: string,
  all: readonly SessionListRow[] | undefined,
  read: ReadonlyMap<string, { readonly title?: string; readonly createdAt: string }>,
  titleOf: SessionTitleOf,
): Promise<SessionStart[]> {
  const created = all
    ? [...all].sort((a, b) => b.createdSeq - a.createdSeq)
    : (
        await coordinator.store.call<SessionListScan>({
          op: 'list',
          filter: { specId, archived: 'exclude' },
          order: 'created',
          scanBudget: WORKSPACE_SESSION_LIMIT,
        })
      ).rows;
  const missing = created.filter((row) => !read.has(row.sessionId)).map((row) => row.sessionId);
  const known = new Map(read);
  if (missing.length) {
    for (const summary of await coordinator.store.call<StoredListSummary[]>({
      op: 'summaries',
      sessionIds: missing,
    })) {
      const title = titleOf(summary.sessionId, summary.title);
      known.set(summary.sessionId, { ...(title ? { title } : {}), createdAt: summary.createdAt });
    }
  }

  // A Session deleted between the scan and the decode is simply absent.
  return created.flatMap((row) => {
    const start = known.get(row.sessionId);

    return start
      ? [
          {
            sessionId: row.sessionId,
            ...(start.title ? { title: start.title } : {}),
            createdAt: start.createdAt,
          },
        ]
      : [];
  });
}

/** The Sessions waiting for the answer to a Task change; none when that cannot be read. */
const taskChangeWaitsOf = async (
  {
    taskChangeWaits,
  }: { readonly taskChangeWaits?: (specId: string) => Promise<ReadonlyMap<string, string>> },
  specId: string,
): Promise<ReadonlyMap<string, string>> =>
  (await taskChangeWaits?.(specId).catch(() => undefined)) ?? new Map<string, string>();

/** The Sessions of a Specification that wait for the owner's input, as Requires attention lists them. */
export interface SpecificationSessionInput {
  /** The `session-input` items, most recent activity first, as the workspace section has them. */
  readonly attention: ReturnType<typeof sessionAttentionOf>;
  /** The store-derived identity of each Session they name (its scope decides who may see it). */
  readonly identities: readonly SessionScopeIdentity[];
}

/**
 * The Specifications list's reading of the Sessions that wait for the owner's input: the same scan
 * and the same items as the workspace `sessions` section's `attention` (an agent attempt that asked
 * a question is one), so a list row and its Overview's Requires attention agree. `undefined` when
 * Sessions are off or the store cannot be read: the row then shows the workflow's facts alone.
 */
export function createSpecificationSessionInput(options: {
  sessions: SessionsRuntime;
  agentSteps?: {
    readonly origins: (specId: string) => Promise<ReadonlyMap<string, AgentStepOrigin>>;
    readonly title: (stored: string | undefined, origin: AgentStepOrigin) => string | undefined;
  };
  /** The Sessions whose agent waits for the owner's answer to the change of its Task (ADR 0026 D24). */
  taskChangeWaits?: (specId: string) => Promise<ReadonlyMap<string, string>>;
}) {
  return async (specId: string): Promise<SpecificationSessionInput | undefined> => {
    const coordinator = options.sessions.coordinator;
    if (!coordinator) {
      return undefined;
    }

    let waiting: Awaited<ReturnType<typeof waitingSessions>>;
    try {
      // The scan first, with the stored titles: most Specifications have no Session waiting.
      waiting = await waitingSessions(
        coordinator,
        specId,
        (_sessionId, stored) => stored,
        await taskChangeWaitsOf(options, specId),
      );
    } catch (error) {
      if (!(error instanceof SessionError)) {
        throw error;
      }

      return undefined;
    }

    // Only a waiting agent step Session needs its step and attempt for its title.
    const agentSteps = options.agentSteps;
    const origins: ReadonlyMap<string, AgentStepOrigin> =
      waiting.length > 0 && agentSteps
        ? await agentSteps.origins(specId).catch(() => new Map())
        : new Map();
    const titled = waiting.map(({ row, title: stored }) => {
      const origin = origins.get(row.sessionId);
      const title = origin && agentSteps ? agentSteps.title(stored, origin) : stored;

      return { row, ...(title ? { title } : {}) };
    });

    return {
      attention: sessionAttentionOf(
        titled.map(({ row, title }) => ({
          id: row.sessionId,
          status: 'attention' as const,
          ...(title ? { title } : {}),
        })),
      ),
      identities: titled.map(({ row }) => ({
        projectId: row.projectId,
        sessionId: row.sessionId,
        ...(row.specId !== undefined ? { specId: row.specId } : {}),
      })),
    };
  };
}

/** Attention first, then active, then the most recently updated Session. */
export function recommendSessions(
  rows: readonly { id: string; status: Status; updatedAt: string }[],
): string[] {
  const rank = (status: Status) => (status === 'attention' ? 0 : status === 'active' ? 1 : 2);

  return [...rows]
    .sort(
      (a, b) =>
        rank(a.status) - rank(b.status) ||
        (a.updatedAt < b.updatedAt ? 1 : a.updatedAt > b.updatedAt ? -1 : 0),
    )
    .map((row) => row.id);
}

/**
 * Project mode: the workspace `sessions` section from the association registry (non-archived, most
 * recent activity first, at most 100 rows), the ranked recommendation and the caller's
 * `startSession` action. Reason precedence: `sessions_disabled`, then `forbidden`, then
 * `no_provider`.
 */
export function createWorkspaceSessionContribution(options: {
  sessions: SessionsRuntime;
  projectId: ProjectIdSource;
  /**
   * Agent step execution Sessions: the step and attempt each was made for (each row's `agentStep`)
   * and the title it is shown with (by its step and attempt unless the owner named it). Absent:
   * stored titles only. Origins that cannot be read leave the rows as stored.
   */
  agentSteps?: {
    readonly origins: (specId: string) => Promise<ReadonlyMap<string, AgentStepOrigin>>;
    readonly title: (stored: string | undefined, origin: AgentStepOrigin) => string | undefined;
  };
  /** The Sessions whose agent waits for the owner's answer to the change of its Task (ADR 0026 D24). */
  taskChangeWaits?: (specId: string) => Promise<ReadonlyMap<string, string>>;
}) {
  function startSession(
    specId: string,
    authz: RequestAuthorization,
  ): { available: boolean; reason?: StartSessionReason } {
    const coordinator = options.sessions.coordinator;
    if (!coordinator) {
      return { available: false, reason: 'sessions_disabled' };
    }

    if (!canStartSession(authz, options.projectId(), specId)) {
      return { available: false, reason: 'forbidden' };
    }

    return coordinator.usable() ? { available: true } : { available: false, reason: 'no_provider' };
  }

  return async (specId: string, context: { readonly authz: RequestAuthorization }) => {
    const action = startSession(specId, context.authz);
    const coordinator = options.sessions.coordinator;
    if (!coordinator) {
      // Disabled Sessions have no readable registry. Clients read this together with the
      // `sessions_disabled` reason of `startSession`: Sessions are turned off, not failing.
      return {
        section: { state: 'unavailable' as const, reason: 'source_unavailable' as const },
        startSession: action,
      };
    }

    const origins: ReadonlyMap<string, AgentStepOrigin> = options.agentSteps
      ? await options.agentSteps.origins(specId).catch(() => new Map())
      : new Map();
    const titleOf: SessionTitleOf = (sessionId, stored) => {
      const origin = origins.get(sessionId);

      return origin && options.agentSteps ? options.agentSteps.title(stored, origin) : stored;
    };

    const asking = await taskChangeWaitsOf(options, specId);
    try {
      const scan = await coordinator.store.call<SessionListScan>({
        op: 'list',
        filter: { specId, archived: 'exclude' },
        order: 'activity',
        scanBudget: WORKSPACE_SESSION_LIMIT + 1,
      });
      const scanned = scan.rows.slice(0, WORKSPACE_SESSION_LIMIT);
      const summaries = scanned.length
        ? await coordinator.store.call<StoredListSummary[]>({
            op: 'summaries',
            sessionIds: scanned.map((row) => row.sessionId),
          })
        : [];
      // The list read's projection: catalogue titles and the effective readiness.
      const byId = new Map(
        summaries.map((summary) => [
          summary.sessionId,
          listedSession(summary, coordinator.provider),
        ]),
      );
      // A Session deleted between the scan and the decode is simply absent.
      const rows = scanned.filter((row) => byId.has(row.sessionId));
      const more = scan.rows.length > WORKSPACE_SESSION_LIMIT;
      const items: WorkspaceSessionItem[] = rows.map((row) => {
        const summary = byId.get(row.sessionId)!;
        const title = titleOf(row.sessionId, summary.title);

        return {
          id: row.sessionId,
          ...(title ? { title } : {}),
          taskIds: row.taskIds ?? [],
          status: asking.has(row.sessionId)
            ? 'attention'
            : workspaceSessionStatus(summary.readiness),
          providerId: summary.providerId,
          ...(summary.providerTitle ? { providerTitle: summary.providerTitle } : {}),
          ...(summary.modelId ? { modelId: summary.modelId } : {}),
          ...(summary.modelTitle ? { modelTitle: summary.modelTitle } : {}),
          ...(summary.effort ? { effort: summary.effort } : {}),
          ...(summary.providerModeTitle ? { providerModeTitle: summary.providerModeTitle } : {}),
          updatedAt: summary.updatedAt,
          // The scanned key, so the rows read in the order their times say.
          lastActivityAt: row.activityAt,
          ...(origins.has(row.sessionId) ? { agentStep: origins.get(row.sessionId)! } : {}),
        };
      });
      // Every Session that waits for input, also one beyond the rows (only scanned when more exist).
      const waiting = more
        ? await waitingSessions(coordinator, specId, titleOf, asking)
        : rows.flatMap((row, index) =>
            items[index]!.status === 'attention'
              ? [{ row, ...(items[index]!.title ? { title: items[index]!.title } : {}) }]
              : [],
          );
      const shown = new Set(rows.map((row) => row.sessionId));
      const sessionStarts = await sessionStartsOf(
        coordinator,
        specId,
        more ? undefined : rows,
        new Map(
          rows.map((row, index) => [
            row.sessionId,
            { title: items[index]!.title, createdAt: byId.get(row.sessionId)!.createdAt },
          ]),
        ),
        titleOf,
      );

      return {
        section: {
          state: 'available' as const,
          data: {
            items,
            ...(more ? { hasMore: true } : {}),
            // A Session that waits for the person's input is Requires attention instead: clients
            // show it there, and its row (status `attention`, from the same readiness) is skipped.
            // Engine attention is the Tasks owner's.
            attention: sessionAttentionOf(
              waiting.map(({ row, title }) => ({
                id: row.sessionId,
                status: 'attention' as const,
                ...(title ? { title } : {}),
              })),
            ),
          },
        },
        // Store-derived identities of the rows and of the waiting Sessions beyond them: the
        // workspace read authorizes every reference without resolving it again.
        sessionIdentities: [
          ...rows,
          ...waiting.map(({ row }) => row).filter((row) => !shown.has(row.sessionId)),
        ].map((row) => ({
          projectId: row.projectId,
          sessionId: row.sessionId,
          ...(row.specId !== undefined ? { specId: row.specId } : {}),
        })),
        // The "Session started" events of the activity history: the 100 newest by creation.
        sessionStarts,
        recommendedSessionIds: recommendSessions(
          rows.map((row, index) => ({
            id: row.sessionId,
            status: items[index]!.status,
            updatedAt: row.updatedAt,
          })),
        ),
        startSession: action,
      };
    } catch (error) {
      // An unreadable Session store is an unavailable section, not a failed workspace read.
      if (!(error instanceof SessionError)) {
        throw error;
      }

      return {
        section: { state: 'unavailable' as const, reason: 'source_unavailable' as const },
        startSession: action,
      };
    }
  };
}
