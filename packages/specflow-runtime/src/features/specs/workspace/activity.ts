import type { WorkspaceActivityRecord, WorkspaceReadModel } from './repository';

/** At most this many activity events are returned (newest first), counted after authorization. */
export const WORKSPACE_ACTIVITY_LIMIT = 50;
const SPECIFICATION_CREATED_EVENT_ID = 'specification-created';
const FIRST_STEP_NOT_STARTED_EVENT_ID = 'first-step-not-started';
const SESSION_STARTED_EVENT_PREFIX = 'session-started.';

const CALENDAR_DATE = /^(\d{4})-(\d{2})-(\d{2})$/u;

/** A Session of the workspace `sessions` section, as the activity history needs it. */
export interface WorkspaceSessionStart {
  readonly sessionId: string;
  /** Absent for an untitled Session; the server never invents a title. */
  readonly title?: string;
  /** ISO date-time the Session was created. */
  readonly createdAt: string;
}

/** The facts the activity history is composed from; each comes from its owner's read. */
export interface WorkspaceActivityInput {
  /** The manifest `created` value as stored; only a valid `YYYY-MM-DD` date becomes an event. */
  readonly created?: string;
  /** The associated non-archived Sessions of the bounded `sessions` section (at most 100). */
  readonly sessionStarts: readonly WorkspaceSessionStart[];
  /**
   * Create was asked to start the first step with an agent and the start was refused: the step's
   * title, why, and when (a record without a time is not an event).
   */
  readonly firstStepNotStarted?: {
    readonly stepTitle: string;
    readonly detail: string;
    readonly at: string;
    /** The agent option's reason and cause, when the refusal names one. */
    readonly agentReason?: WorkspaceActivityRecord['agentReason'];
    readonly agentCause?: WorkspaceActivityRecord['agentCause'];
  };
}

/**
 * Project mode's partial activity history: "Specification created" (from the manifest date), one
 * "Session started" per associated Session of the bounded `sessions` section, and the refused agent
 * start of the first step Create was asked to run, when there was one. Newest first; a
 * date-only value sorts as the start of its calendar day (UTC), so same-day Session events sort
 * above it. Session events carry `targetId = relatedSessionId = sessionId`, so the workspace
 * authorization drops every Session the caller may not view.
 */
export function composeWorkspaceActivity(
  input: WorkspaceActivityInput,
): WorkspaceReadModel['sections']['activity'] {
  const events: { record: WorkspaceActivityRecord; sortKey: string }[] = input.sessionStarts.map(
    (session) => ({
      record: {
        id: SESSION_STARTED_EVENT_PREFIX + session.sessionId,
        occurredAt: session.createdAt,
        kind: 'session',
        event: 'session_started',
        title: session.title ?? '',
        description: 'Session started',
        targetId: session.sessionId,
        relatedSessionId: session.sessionId,
      },
      sortKey: session.createdAt,
    }),
  );

  const refused = input.firstStepNotStarted;
  if (refused !== undefined && !Number.isNaN(Date.parse(refused.at))) {
    events.push({
      record: {
        id: FIRST_STEP_NOT_STARTED_EVENT_ID,
        occurredAt: refused.at,
        kind: 'info',
        event: 'first_step_not_started',
        title: refused.stepTitle,
        description: refused.detail,
        ...(refused.agentReason ? { agentReason: refused.agentReason } : {}),
        ...(refused.agentCause ? { agentCause: refused.agentCause } : {}),
      },
      sortKey: refused.at,
    });
  }

  if (input.created !== undefined && isCalendarDate(input.created)) {
    events.push({
      record: {
        id: SPECIFICATION_CREATED_EVENT_ID,
        occurredAt: input.created,
        kind: 'info',
        event: 'specification_created',
        title: 'Specification created',
        description: '',
      },
      sortKey: input.created + 'T00:00:00Z',
    });
  }

  const items = events
    .sort((a, b) => compareInstants(b.sortKey, a.sortKey))
    .map((event) => event.record);

  return { state: 'available', data: { items } };
}

/** A real calendar date in `YYYY-MM-DD` form (not `2026-02-30`). */
export function isCalendarDate(value: string): boolean {
  const match = CALENDAR_DATE.exec(value);
  if (!match) {
    return false;
  }

  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const date = new Date(Date.UTC(year, month - 1, day));

  return (
    date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
  );
}

function compareInstants(a: string, b: string): number {
  const left = Date.parse(a);
  const right = Date.parse(b);
  if (Number.isNaN(left) || Number.isNaN(right)) {
    return a < b ? -1 : a > b ? 1 : 0;
  }

  return left - right;
}
