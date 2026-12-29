import {
  RUNNING_WORK_STATES,
  type ActiveWork,
  type WorkspaceAttention,
} from '@nevo/specflow-contracts/specs/workspace';

import type { WorkspaceReadModel } from './repository';

type Sections = WorkspaceReadModel['sections'];

/** The Sessions owner's code of a Session that waits for the owner's input. */
const SESSION_INPUT = 'session-input';

/** The Sessions that wait for the owner's input: the Sessions owner's `session-input` items. */
export function waitingSessionIdsOf(
  attention: readonly Pick<WorkspaceAttention, 'kind' | 'code' | 'targetId'>[],
): Set<string> {
  return new Set(
    attention.flatMap((item) =>
      item.kind === 'session' && item.code === SESSION_INPUT && item.targetId
        ? [item.targetId]
        : [],
    ),
  );
}

/**
 * A `working` attempt whose Session waits for the owner's input (`waiting`, {@link
 * waitingSessionIdsOf}) is `waiting-for-owner` and needs the owner; its time is the Session's last
 * update when `updated` has it. The rest stand as they are. Pure.
 */
export function withSessionInput(
  works: readonly ActiveWork[],
  waiting: ReadonlySet<string>,
  updated: ReadonlyMap<string, string> = new Map(),
): ActiveWork[] {
  return works.map((work): ActiveWork => {
    if (work.state !== 'working' || !work.sessionId || !waiting.has(work.sessionId)) {
      return work;
    }

    return {
      ...work,
      state: 'waiting-for-owner',
      needsOwner: true,
      activityAt: updated.get(work.sessionId) ?? work.activityAt,
    };
  });
}

/**
 * The Tasks' active works as the workspace shows them, composed from the two owners' facts the read
 * already returned (no foreign read):
 *
 * - a `working` attempt whose Session waits for the owner's input (the Sessions section's
 *   `session-input` item, the one Requires attention lists) is `waiting-for-owner`
 *   ({@link withSessionInput}). An attempt is never waiting without that item, so the two lists
 *   agree;
 * - then ordered ({@link orderActiveWorks}).
 *
 * The Tasks section stands as it is when it is unavailable. Pure.
 */
export function composeActiveWorks(
  tasks: Sections['tasks'],
  sessions: Sections['sessions'],
): Sections['tasks'] {
  if (tasks.state !== 'available') {
    return tasks;
  }

  const waiting = waitingSessionIdsOf(
    sessions.state === 'available' ? sessions.data.attention : [],
  );
  const updated = new Map(
    sessions.state === 'available'
      ? sessions.data.items.map((item) => [item.id, item.updatedAt] as const)
      : [],
  );
  const works = withSessionInput(tasks.data.activeWorks, waiting, updated);

  return { state: 'available', data: { ...tasks.data, activeWorks: orderActiveWorks(works) } };
}

/** How many of the works run now (`RUNNING_WORK_STATES`): the Now's and the list row's "running". */
export function runningWorkCount(works: readonly ActiveWork[]): number {
  return works.filter((work) => RUNNING_WORK_STATES.has(work.state)).length;
}

/** How many of the works are worked on by a person (`owner-working`). */
export function ownerWorkingCount(works: readonly ActiveWork[]): number {
  return works.filter((work) => work.state === 'owner-working').length;
}

/**
 * Those that need the owner first and those whose answer is saved, where nobody works, last; within
 * each the most recent activity, then Task id. Pure.
 */
export function orderActiveWorks(works: readonly ActiveWork[]): ActiveWork[] {
  const time = (work: ActiveWork) => {
    const parsed = Date.parse(work.activityAt);

    return Number.isNaN(parsed) ? Number.NEGATIVE_INFINITY : parsed;
  };

  const rank = (work: ActiveWork) => (work.needsOwner ? 0 : work.state === 'answer-saved' ? 2 : 1);

  return [...works].sort(
    (a, b) =>
      rank(a) - rank(b) ||
      time(b) - time(a) ||
      (a.taskId < b.taskId ? -1 : a.taskId > b.taskId ? 1 : 0),
  );
}
