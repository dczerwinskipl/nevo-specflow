import type { WorkspaceAttention } from '@nevo/specflow-contracts/specs/workspace';
import { SessionCapabilities } from '@nevo/specflow-contracts/sessions';

import type { RequestAuthorization } from '../../../auth';
import { sessionScope, type SessionScopeIdentity } from '../../../sessions';
import { workflowAttentionSignal } from '../repository/engine-repository';
import type { CurrentSpecRecord } from '../repository/model';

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
 * The items the Tasks' open agent attempts add to Requires attention (`attempt-interrupted`,
 * `attempt-outcome-unknown`); `undefined` when the Tasks cannot be read now.
 */
export type OverviewAttemptAttentionSource = (
  specId: string,
) => Promise<readonly WorkspaceAttention[] | undefined>;

/**
 * Where the current Turn of the Specification's own open agent attempt is (agent step execution's
 * reading, the one its Now uses); `undefined` when it knows none. `step` and `attempt` name the
 * attempt it read.
 */
export interface SpecificationAttemptTurn {
  readonly step: string;
  readonly attempt: number;
  readonly turn: 'working' | 'stopping' | 'unknown' | 'ended' | 'session-missing';
  readonly applying?: boolean;
}

export type OverviewSpecificationAttemptSource = (
  specId: string,
) => Promise<SpecificationAttemptTurn | undefined>;

/** What a list row adds to its workflow's attention, from the owners the Overview reads too. */
export interface OverviewRowAttentionSources {
  readonly sessionInput?: OverviewSessionInputSource;
  readonly attemptAttention?: OverviewAttemptAttentionSource;
  /** The Specification's own agent attempt (a step of the Specification, not of a Task). */
  readonly specificationAttempt?: OverviewSpecificationAttemptSource;
}

/** The codes of an open agent attempt the owner has to decide on, as the Tasks' items use them. */
const ATTEMPT_INTERRUPTED = 'attempt-interrupted';
const ATTEMPT_OUTCOME_UNKNOWN = 'attempt-outcome-unknown';

/**
 * The Requires attention item of the Specification's own agent attempt, as a Task's attempt adds
 * one (dogfood 5b: a Specification step's attempt that a hard kill interrupted read "agent working"
 * on its list row): `attempt-interrupted` when its Turn ended without a result that moved the run
 * (or it never got its Session), `attempt-outcome-unknown` when its process may still run, nothing
 * while it works or is stopping. Only for the attempt the row names (an agent's, at its step).
 * Pure.
 */
export function specificationAttemptItem(
  spec: CurrentSpecRecord,
  turn: SpecificationAttemptTurn | undefined,
): WorkspaceAttention | undefined {
  const workflow = spec.workflow;
  if (
    !turn ||
    workflow?.kind !== 'step' ||
    workflow.state !== 'active' ||
    workflow.attempt?.actor.class !== 'agent' ||
    workflow.attempt.number !== turn.attempt
  ) {
    return undefined;
  }

  const interrupted = (turn.turn === 'ended' && !turn.applying) || turn.turn === 'session-missing';
  if (!interrupted && turn.turn !== 'unknown') {
    return undefined;
  }

  return {
    id: `specification-attention.${spec.id}.attempt`,
    kind: 'specification',
    title: spec.title,
    targetId: spec.id,
    priority: 'normal',
    ...(interrupted
      ? {
          reason:
            'The agent stopped without a result: continue it, take it over or return the step.',
          code: ATTEMPT_INTERRUPTED,
        }
      : {
          reason: 'SpecFlow cannot tell whether the agent is still working: check its outcome.',
          code: ATTEMPT_OUTCOME_UNKNOWN,
        }),
    ...(workflow.step ? { stepTitle: workflow.step.title } : {}),
    actor: 'owner',
  };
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
 * attempts (the Specification's own and its Tasks'). The count is all of them; the first item is the one the Overview lists first (by
 * priority, then in its order: a broken Task, a Session that waits for input, the workflow's items,
 * the attempts' items). A row whose workflow cannot be read stays as it is. Pure.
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
  const attention =
    own?.first.priority === 'critical'
      ? own
      : session
        ? { first: session }
        : (own ?? (attempt ? { first: attempt } : undefined));

  return {
    ...spec,
    ...(attention ? { attention } : {}),
    signals: [...spec.signals.filter((entry) => entry !== workflow), signal],
  };
}

/** Whether a row can have attention beyond its workflow's: its workflow is read and not ended. */
function mayNeedOwner(spec: CurrentSpecRecord): boolean {
  return spec.signals !== null && spec.workflow !== null && spec.workflow.kind !== 'ended';
}

/** Whether a row's own step has an agent attempt: the Specification's step an agent works on. */
function hasAgentAttempt(spec: CurrentSpecRecord): boolean {
  return (
    spec.workflow?.kind === 'step' &&
    spec.workflow.state === 'active' &&
    spec.workflow.attempt?.actor.class === 'agent'
  );
}

/** Whether a row's Tasks can have an open agent attempt: some Task is in progress at a wait step. */
function mayHaveAttempts(spec: CurrentSpecRecord): boolean {
  return spec.workflow?.kind === 'step' && (spec.workflow.tasks?.inProgress ?? 0) > 0;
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
 * Specifications at a time. A reading that fails is logged and leaves that row with its workflow's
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
  const { sessionInput, attemptAttention, specificationAttempt } = sources;
  if (!sessionInput && !attemptAttention && !specificationAttempt) {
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

    const [input, attempts, own] = await Promise.all([
      sessionInput ? read(spec, 'waiting Sessions', () => sessionInput(spec.id)) : undefined,
      attemptAttention && mayHaveAttempts(spec)
        ? read(spec, 'agent attempts', () => attemptAttention(spec.id))
        : undefined,
      specificationAttempt && hasAgentAttempt(spec)
        ? read(spec, 'agent attempt', () => specificationAttempt(spec.id))
        : undefined,
    ]);
    const ownItem = specificationAttemptItem(spec, own);

    return withRowAttention(spec, {
      sessions: input ? permittedSessionInput(spec.id, input, context.authorization) : [],
      attempts: [...(ownItem ? [ownItem] : []), ...(attempts ?? [])],
    });
  });
}
