import {
  attentionPlacementOf,
  type ActiveWork,
  type WorkspaceAttention,
} from '@nevo/specflow-contracts/specs/workspace';
import { SessionCapabilities } from '@nevo/specflow-contracts/sessions';

import type { RequestAuthorization } from '../../../auth';
import { sessionScope, type SessionScopeIdentity } from '../../../sessions';
import { workflowAttentionSignal } from '../repository/engine-repository';
import type { CurrentSpecRecord } from '../repository/model';
import {
  ownerWorkingCount,
  runningWorkCount,
  waitingSessionIdsOf,
  withSessionInput,
} from '../../workspace/active-works';

/**
 * The Sessions of one Specification that wait for the owner's input (any associated Session whose
 * question or permission waits), as its Overview's Requires attention lists them, with the identity
 * of each.
 */
export interface OverviewSessionInput {
  readonly attention: readonly WorkspaceAttention[];
  readonly identities: readonly SessionScopeIdentity[];
}

/** The Sessions owner's reading of one Specification; `undefined` when it cannot answer. */
export type OverviewSessionInputSource = (
  specId: string,
) => Promise<OverviewSessionInput | undefined>;

/**
 * One Specification's open attempts, from the reading its Overview's Tasks come from: the items
 * they add to Requires attention (`attempt-interrupted`, `attempt-outcome-unknown`: the
 * Specification's own and its Tasks') and the Tasks' active works.
 */
export interface OverviewRowAttempts {
  readonly attention: readonly WorkspaceAttention[];
  readonly works: readonly ActiveWork[];
}

/** {@link OverviewRowAttempts} of one Specification; `undefined` when its Tasks cannot be read now. */
export type OverviewRowAttemptsSource = (
  specId: string,
) => Promise<OverviewRowAttempts | undefined>;

/** What a list row adds to its workflow's facts, from the owners the Overview reads too. */
export interface OverviewRowAttentionSources {
  readonly sessionInput?: OverviewSessionInputSource;
  readonly attempts?: OverviewRowAttemptsSource;
}

/** Where a failed reading of one row is reported (the request's logger). */
export interface OverviewRowAttentionLog {
  error(details: object, message: string): void;
}

/** At most this many Specifications are read at once for their rows' attention. */
export const ROW_ATTENTION_CONCURRENCY = 4;

/** The items the caller may see: a Session of this Specification they may view, as the Overview. */
export function permittedSessionInput(
  specId: string,
  input: OverviewSessionInput,
  authorization: RequestAuthorization,
): WorkspaceAttention[] {
  const owners = new Map(input.identities.map((identity) => [identity.sessionId, identity]));

  return input.attention.filter((item) => {
    const owner = item.targetId ? owners.get(item.targetId) : undefined;

    return (
      owner?.specId === specId &&
      authorization.can({
        resource: SessionCapabilities,
        capability: SessionCapabilities.capabilities.View,
        scope: sessionScope(owner, SessionCapabilities.capabilities.View),
      })
    );
  });
}

/**
 * A list row with the Overview's other Requires attention items added to its workflow's (dogfood
 * round 5, D9): the Sessions that wait for the owner's input and the interrupted or unknown agent
 * attempts (the Specification's own and its Tasks'). The count is all of them; the lead item is the
 * first the Overview shows as Needs you (`attentionPlacementOf`), else the first, in the Overview's
 * Needs you order: the attempts' items (its attempt rows) first, then by priority a broken Task, a
 * Session that waits for input and the workflow's items. A row whose workflow cannot be read stays as it is. Pure.
 */
export function withRowAttention(
  spec: CurrentSpecRecord,
  added: {
    readonly sessions: readonly WorkspaceAttention[];
    readonly attempts: readonly WorkspaceAttention[];
  },
): CurrentSpecRecord {
  const count = added.sessions.length + added.attempts.length;
  if (count === 0 || spec.signals === null || spec.workflow === null) {
    return spec;
  }

  const workflow = spec.signals.find((signal) => signal.id === 'workflow-attention');
  const signal = workflowAttentionSignal(spec.id, (workflow?.count ?? 0) + count)!;
  const own = spec.attention;
  const session = added.sessions[0];
  const attempt = added.attempts[0];
  // The Overview's Needs you order (attempt rows before attention rows), then the workspace's
  // attention order (a broken Task, a Session that waits for input, the workflow's items); the lead
  // is the first the Overview shows as Needs you, else the first of them.
  const ordered = [
    attempt ? { first: attempt } : undefined,
    own?.first.priority === 'critical' ? own : undefined,
    session ? { first: session } : undefined,
    own,
  ].filter((candidate) => candidate !== undefined);
  const attention =
    ordered.find((candidate) => attentionPlacementOf(candidate.first) === 'needs-you') ??
    ordered[0];

  return {
    ...spec,
    ...(attention ? { attention } : {}),
    signals: [...spec.signals.filter((entry) => entry !== workflow), signal],
  };
}

/**
 * A wait step's Task counts with how many of its started Tasks run now, as the Overview's Now
 * counts them: the Tasks' active works with the Sessions' facts applied (a `working` attempt whose
 * Session waits for input is `waiting-for-owner`, {@link withSessionInput}), then those in
 * `RUNNING_WORK_STATES`. Any other row stands as it is. Pure.
 */
export function withRunningTasks(
  spec: CurrentSpecRecord,
  works: readonly ActiveWork[],
  sessions: readonly WorkspaceAttention[],
): CurrentSpecRecord {
  const workflow = spec.workflow;
  if (workflow?.kind !== 'step' || !workflow.tasks) {
    return spec;
  }

  const adjusted = withSessionInput(works, waitingSessionIdsOf(sessions));
  const running = runningWorkCount(adjusted);
  const ownerWorking = ownerWorkingCount(adjusted);

  return {
    ...spec,
    workflow: {
      ...workflow,
      tasks: {
        ...workflow.tasks,
        running,
        ...(ownerWorking > 0 ? { ownerWorking } : {}),
      },
    },
  };
}

/** Whether a row can have attention beyond its workflow's: its workflow is read and not ended. */
function mayNeedOwner(spec: CurrentSpecRecord): boolean {
  return spec.signals !== null && spec.workflow !== null && spec.workflow.kind !== 'ended';
}

/**
 * Whether a row can have an open agent attempt: an agent works on its own step (dogfood 5b: a hard
 * kill left one interrupted that read "agent working"), or some Task is in progress at a wait step.
 */
function mayHaveAttempts(spec: CurrentSpecRecord): boolean {
  // A row where only the Specification's own agent works now takes the full Tasks inspection too:
  // the price of one shared rule, the Overview's items, for the row and the Overview.
  return (
    spec.workflow?.kind === 'step' &&
    (spec.workflow.attempt?.actor.class === 'agent' || (spec.workflow.tasks?.inProgress ?? 0) > 0)
  );
}

/** Each item mapped by `map`, at most `limit` at once, results in the items' order. */
async function mapBounded<T, R>(
  items: readonly T[],
  limit: number,
  map: (item: T) => Promise<R>,
): Promise<R[]> {
  const results: R[] = new Array<R>(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const index = next;
      next += 1;
      results[index] = await map(items[index]!);
    }
  };

  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));

  return results;
}

/**
 * The visible rows with the Overview's other Requires attention items, read only for rows that can
 * have them (a readable workflow that has not ended; attempts only with a Task in progress), a few
 * Specifications at a time; the attempts' reading also counts a wait step's running Tasks
 * ({@link withRunningTasks}). A reading that fails is logged and leaves that row with its workflow's
 * facts: one Specification never fails the list.
 */
export async function composeRowAttention(
  specs: readonly CurrentSpecRecord[],
  sources: OverviewRowAttentionSources,
  context: {
    readonly authorization: RequestAuthorization;
    readonly log?: OverviewRowAttentionLog;
  },
): Promise<CurrentSpecRecord[]> {
  const { sessionInput, attempts: attemptsOf } = sources;
  if (!sessionInput && !attemptsOf) {
    return [...specs];
  }

  const read = async <T>(
    spec: CurrentSpecRecord,
    what: string,
    reading: () => Promise<T | undefined>,
  ): Promise<T | undefined> => {
    try {
      return await reading();
    } catch (error) {
      context.log?.error(
        { specId: spec.id, err: error },
        `The ${what} of a Specifications list row could not be read`,
      );

      return undefined;
    }
  };

  return mapBounded(specs, ROW_ATTENTION_CONCURRENCY, async (spec) => {
    if (!mayNeedOwner(spec)) {
      return spec;
    }

    const [input, attempts] = await Promise.all([
      sessionInput ? read(spec, 'waiting Sessions', () => sessionInput(spec.id)) : undefined,
      attemptsOf && mayHaveAttempts(spec)
        ? read(spec, 'agent attempts', () => attemptsOf(spec.id))
        : undefined,
    ]);
    const sessions = input ? permittedSessionInput(spec.id, input, context.authorization) : [];
    // From the same reading, no other: the running Tasks of a wait step (none read, none known).
    const counted = attempts ? withRunningTasks(spec, attempts.works, sessions) : spec;

    return withRowAttention(counted, { sessions, attempts: attempts?.attention ?? [] });
  });
}
