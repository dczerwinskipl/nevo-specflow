import { agentAttemptBindingOf, type AttentionItem } from '@nevo/specflow-engine';
import type { AgentTurnEnd } from '@nevo/specflow-contracts/workflow';
import type {
  ActiveWork,
  ActiveWorkAgent,
  WorkspaceAttention,
} from '@nevo/specflow-contracts/specs/workspace';

import { workflowOf, type InspectionBasis } from '../engine/projection';

/**
 * The open agent attempt of a Task, or the agent result that waits for the owner, as ONE Engine
 * reading recorded it: the active attempt of a run at an agent's step, or the attempt whose result
 * waits at `awaiting-confirmation`. Pure facts; where its Turn stands is the Runtime's
 * ({@link AgentTurnActivity}).
 */
export interface OpenAgentAttempt {
  readonly taskId: string;
  readonly taskTitle: string;
  readonly step: { readonly id: string; readonly title: string };
  readonly attempt: number;
  readonly position: 'active' | 'awaiting-confirmation';
  readonly actor: ActiveWorkAgent;
  readonly sessionId?: string;
  readonly startedAt: string;
  readonly endedAt?: string;
  /** The owner's answer to its result while it is not applied (ADR 0049). */
  readonly answer?: NonNullable<ActiveWork['answer']> & { readonly savedAt: string };
}

/**
 * The open attempt a person works on themself (they started the step, or took it over from the
 * agent), as ONE Engine reading recorded it: the active attempt of a run whose actor is a person.
 */
export interface OpenOwnerAttempt {
  readonly taskId: string;
  readonly taskTitle: string;
  readonly step: { readonly id: string; readonly title: string };
  readonly attempt: number;
  readonly actorId: string;
  readonly startedAt: string;
}

/**
 * Where the current Turn of an open agent attempt is, as agent step execution knows it (its
 * journal, its execution claim and its Session): `applying` while the agent's proposed result is
 * being applied after its Turn ended. `step` and `attempt` name the attempt it read, so a reading
 * of another attempt is never applied to this one.
 */
export interface AgentTurnActivity {
  readonly step: string;
  readonly attempt: number;
  readonly turn: 'working' | 'stopping' | 'unknown' | 'ended' | 'session-missing' | 'unrecorded';
  readonly applying?: boolean;
  /** When the current Turn was bound (it started). */
  readonly startedAt: string;
  /** When the current Turn ended, once it has. */
  readonly endedAt?: string;
  /**
   * Why the ended Turn ended, from its Session's record (`AgentAttemptView.turn.end`). `no-result`:
   * the agent ended its Turn itself and waits for the owner's answer. Absent when a refused result, a
   * return of the attempt or a message the agent has not got is what the owner has to know instead.
   */
  readonly end?: AgentTurnEnd;
  /** When the agent asked for a change of its Task the owner has not answered (ADR 0026 D24). */
  readonly taskChangeAt?: string;
}

/**
 * The Runtime's reading of a subject's open agent attempt (a Task's, or the Specification's own);
 * `undefined` when it knows none.
 */
export type AgentTurnActivitySource = (
  subject:
    | { readonly kind: 'task'; readonly specId: string; readonly taskId: string }
    | { readonly kind: 'specification'; readonly specId: string },
) => Promise<AgentTurnActivity | undefined>;

/** The attention code of a Task whose agent attempt stopped (the owner decides). */
export const ATTEMPT_INTERRUPTED = 'attempt-interrupted';
/** The attention code of a Task whose agent's process may still run (the owner checks its outcome). */
export const ATTEMPT_OUTCOME_UNKNOWN = 'attempt-outcome-unknown';

/**
 * The open agent attempts of the reading's Tasks (Task id order): a run active at a step an agent
 * works on, or waiting for the owner's confirmation of an agent's result. A Task whose pinned
 * workflow changed has none (nothing of its run is interpreted). Pure.
 */
export function openAgentAttemptsOf(
  basis: Pick<InspectionBasis, 'reading' | 'catalogue'>,
): OpenAgentAttempt[] {
  const attempts: OpenAgentAttempt[] = [];
  for (const { record, position, ...open } of openAttemptsOf(basis)) {
    const actor = record.actor;
    if (actor?.class !== 'agent') {
      continue;
    }

    const binding = agentAttemptBindingOf(record);
    const effort = binding?.launch?.effort;
    const answer = binding && basis.reading.answers.get(binding.attemptId);
    const { details } = actor;
    attempts.push({
      ...open,
      attempt: position.attempt,
      position: position.state,
      actor: {
        provider: details.provider,
        ...(details.providerTitle !== undefined ? { providerTitle: details.providerTitle } : {}),
        ...(details.model !== undefined ? { model: details.model } : {}),
        ...(details.modelTitle !== undefined ? { modelTitle: details.modelTitle } : {}),
        ...(effort !== undefined ? { effort } : {}),
      },
      ...(details.sessionId ? { sessionId: details.sessionId } : {}),
      startedAt: record.startedAt,
      ...(record.endedAt !== undefined ? { endedAt: record.endedAt } : {}),
      ...(answer
        ? {
            answer: {
              state: answer.state,
              decision: answer.decision,
              savedAt: answer.savedAt,
              ...(answer.reason ? { reason: answer.reason } : {}),
            },
          }
        : {}),
    });
  }

  return attempts;
}

/**
 * The open attempts people work on themselves (Task id order): a run active at a step whose
 * attempt's actor is a person, whether they started it or took it over from the agent. A Task whose
 * pinned workflow changed has none. Pure.
 */
export function openOwnerAttemptsOf(
  basis: Pick<InspectionBasis, 'reading' | 'catalogue'>,
): OpenOwnerAttempt[] {
  return openAttemptsOf(basis).flatMap(({ record, position, ...open }) =>
    position.state === 'active' && record.actor?.class === 'human'
      ? [
          {
            ...open,
            attempt: position.attempt,
            actorId: record.actor.details.actorId,
            startedAt: record.startedAt,
          },
        ]
      : [],
  );
}

/**
 * The attempt each Task's run is at, active or waiting for the owner's confirmation, with its
 * record and its step's title (Task id order). A changed workflow is its own attention item
 * (`definition-changed`): its run is not read.
 */
function openAttemptsOf(basis: Pick<InspectionBasis, 'reading' | 'catalogue'>) {
  return basis.reading.inspection.tasks.flatMap((entry) => {
    const run = entry.record.run;
    const position = run?.position;
    if (
      !run ||
      entry.definitionChanged ||
      (position?.state !== 'active' && position?.state !== 'awaiting-confirmation')
    ) {
      return [];
    }

    const record = run.attempts.find(
      (candidate) => candidate.step === position.step && candidate.attempt === position.attempt,
    );
    if (!record) {
      return [];
    }

    const title = workflowOf(basis.catalogue, entry)?.steps.find(
      (step) => step.id === position.step,
    )?.title;

    return [
      {
        taskId: entry.record.taskId,
        taskTitle: entry.record.title,
        step: { id: position.step, title: title ?? position.step },
        position,
        record,
      },
    ];
  });
}

/**
 * The Specification's own active agent attempt (its run at a step an agent works on), as ONE Engine
 * reading recorded it; `undefined` when there is none, or its pinned workflow changed. Pure.
 */
export function openSpecificationAttemptOf(
  basis: Pick<InspectionBasis, 'reading' | 'catalogue'>,
): SpecificationAttempt | undefined {
  const specification = basis.reading.inspection.specification;
  const run = specification?.record.run;
  const position = run?.position;
  if (!run || specification.definitionChanged || position?.state !== 'active') {
    return undefined;
  }

  const record = run.attempts.find(
    (candidate) => candidate.step === position.step && candidate.attempt === position.attempt,
  );
  if (!record || record.actor?.class !== 'agent') {
    return undefined;
  }

  const title = run.definition?.steps.find((step) => step.id === position.step)?.title;

  return {
    step: { id: position.step, title: title ?? position.step },
    attempt: position.attempt,
    startedAt: record.startedAt,
  };
}

/** What the state of an active agent attempt is read from: its step, number and start. */
export interface SpecificationAttempt {
  readonly step: { readonly id: string; readonly title: string };
  readonly attempt: number;
  readonly startedAt: string;
}

/**
 * Where an active agent attempt stands, from its Turn: `waiting-for-owner` while the change of its Task
 * the agent asked for has no answer, also once its Turn ended, `working` while the Turn runs or its
 * proposed result is applied (and when the Runtime cannot read the Turn: nothing says it stopped),
 * `stopping` once the owner stopped it, `outcome-unknown` when SpecFlow cannot tell whether its
 * process still runs, or has no record of the attempt (the owner checks the outcome; it is never
 * said to have stopped), else
 * `stopped`: the Turn ended without a result that moved the run, or it never got its Session
 * (the owner continues, takes over or returns). With the time that state began.
 */
export function activeStateOf(
  attempt: Pick<OpenAgentAttempt, 'step' | 'attempt' | 'startedAt'>,
  turn: AgentTurnActivity | undefined,
): {
  readonly state: ActiveWork['state'];
  readonly at: string;
  /** `stopped` after its Turn ended: why it stopped, when its Session recorded that. */
  readonly stop?: AgentTurnEnd;
  /** `outcome-unknown` without a record of the attempt: there is no Turn to check. */
  readonly unrecorded?: true;
  /** `waiting-for-owner` once no Turn of it runs: there is nothing to stop. */
  readonly turnEnded?: true;
} {
  const current =
    turn?.step === attempt.step.id && turn.attempt === attempt.attempt ? turn : undefined;
  if (!current) {
    return { state: 'working', at: attempt.startedAt };
  }

  if (current.taskChangeAt !== undefined && !current.applying) {
    return {
      state: 'waiting-for-owner',
      at: current.taskChangeAt,
      ...(current.turn === 'ended' || current.turn === 'session-missing'
        ? { turnEnded: true }
        : {}),
    };
  }

  switch (current.turn) {
    case 'working':
      return { state: 'working', at: current.startedAt };
    case 'stopping':
      return { state: 'stopping', at: current.startedAt };
    case 'ended':
      return current.applying
        ? { state: 'working', at: current.endedAt ?? current.startedAt }
        : {
            state: 'stopped',
            at: current.endedAt ?? current.startedAt,
            ...(current.end ? { stop: current.end } : {}),
          };
    // Its process may still run: never said to have stopped.
    case 'unknown':
      return { state: 'outcome-unknown', at: current.startedAt };
    case 'unrecorded':
      return { state: 'outcome-unknown', at: current.startedAt, unrecorded: true };
    case 'session-missing':
      return { state: 'stopped', at: current.startedAt };
  }
}

/**
 * The Requires attention item of a stopped attempt, or one whose outcome is unknown, on what it
 * works on: its Task, or the Specification itself (the Overview and the list row say the same). An
 * agent that ended its Turn without a result waits for the owner's answer (`answer-session`).
 */
export function attemptItem(
  target:
    | { readonly kind: 'task'; readonly taskId: string; readonly title: string }
    | { readonly kind: 'specification'; readonly specId: string; readonly title: string },
  stepTitle: string,
  state: 'stopped' | 'outcome-unknown',
  stop?: AgentTurnEnd,
): WorkspaceAttention {
  const where = target.kind === 'task' ? ' on the Task' : '';

  return {
    id:
      target.kind === 'task'
        ? `task-attention.${target.taskId}`
        : `specification-attention.${target.specId}.attempt`,
    kind: target.kind,
    title: target.title,
    targetId: target.kind === 'task' ? target.taskId : target.specId,
    priority: 'normal',
    ...(state === 'stopped'
      ? {
          reason:
            stop?.cause === 'no-result'
              ? 'The agent is waiting for your answer: reply in its session.'
              : `The agent stopped without a result: continue it, take it over or return the step${where}.`,
          code: ATTEMPT_INTERRUPTED,
          ...(stop?.cause === 'no-result' ? { action: 'answer-session' as const } : {}),
        }
      : {
          reason: `SpecFlow cannot tell whether the agent is still working: check its outcome${where}.`,
          code: ATTEMPT_OUTCOME_UNKNOWN,
        }),
    stepTitle,
    actor: 'owner',
  };
}

/**
 * The Requires attention item the Specification's own active agent attempt adds: stopped or
 * outcome unknown by its Turn ({@link activeStateOf}, which reads only a Turn of the same step and
 * attempt), unless the Engine already has an item on the Specification for that step. Pure.
 */
export function specificationAttemptAttentionOf(input: {
  readonly specId: string;
  readonly specificationTitle: string;
  readonly attempt: SpecificationAttempt | undefined;
  readonly turn: AgentTurnActivity | undefined;
  readonly attention: readonly AttentionItem[];
}): WorkspaceAttention | undefined {
  const { attempt } = input;
  if (!attempt) {
    return undefined;
  }

  const { state, stop } = activeStateOf(attempt, input.turn);
  const named = input.attention.some(
    (item) => item.subject.kind === 'specification' && item.step === attempt.step.id,
  );
  if ((state !== 'stopped' && state !== 'outcome-unknown') || named) {
    return undefined;
  }

  return attemptItem(
    { kind: 'specification', specId: input.specId, title: input.specificationTitle },
    attempt.step.title,
    state,
    stop,
  );
}

/**
 * The Tasks' active works and the attention items their state adds, from ONE reading: its open
 * agent attempts and its attention projection, with the Runtime's reading of each active attempt's
 * Turn. One entry per Task, in Task id order (the workspace composition orders them):
 *
 * - an attempt whose result waits for the owner is listed exactly when the attention projection has
 *   its Task's `awaiting-confirmation` item (the Engine lists none for a Task that is not open); an
 *   active attempt with that item holds its suspension for the owner (#328) and is listed so too;
 * - one whose answer the owner gave already is `answer-saved` until it is applied (ADR 0049);
 * - an active attempt is `working`, `stopping`, `outcome-unknown` or `stopped`
 *   ({@link activeStateOf}); each stopped one adds its Task's `attempt-interrupted` item and
 *   each unknown one its `attempt-outcome-unknown` item, unless the Engine has an item on
 *   that Task already (a hold): at most one item per Task, and the Task always has one.
 *
 * - an attempt a person works on themself is `owner-working` since it started: active work that
 *   needs no one and adds no item.
 *
 * `waiting-for-owner` for a change of its Task the agent asked for is known here; for a question or a
 * permission it is the Sessions' fact, applied where the workspace composes both. Pure.
 */
export function activeWorksOf(input: {
  readonly attempts: readonly OpenAgentAttempt[];
  /** The attempts people work on themselves; none by default. */
  readonly ownerAttempts?: readonly OpenOwnerAttempt[];
  readonly attention: readonly AttentionItem[];
  readonly turns: ReadonlyMap<string, AgentTurnActivity>;
}): { readonly works: ActiveWork[]; readonly attention: WorkspaceAttention[] } {
  const confirming = new Set<string>();
  const named = new Set<string>();
  for (const item of input.attention) {
    if (item.subject.kind === 'task') {
      named.add(item.subject.taskId);
      if (item.reason === 'awaiting-confirmation') {
        confirming.add(item.subject.taskId);
      }
    }
  }

  const works: ActiveWork[] = [];
  const attention: WorkspaceAttention[] = [];
  for (const attempt of input.attempts) {
    let state: ActiveWork['state'];
    let at: string;
    let stop: AgentTurnEnd | undefined;
    let unrecorded: true | undefined;
    let turnEnded: true | undefined;
    const answer = attempt.position === 'awaiting-confirmation' ? attempt.answer : undefined;
    if (answer?.state === 'saved') {
      state = 'answer-saved';
      at = answer.savedAt;
    } else if (attempt.position === 'awaiting-confirmation') {
      if (!confirming.has(attempt.taskId)) {
        continue;
      }

      state = 'awaiting-confirmation';
      at = attempt.endedAt ?? attempt.startedAt;
    } else if (confirming.has(attempt.taskId)) {
      // An active attempt the Engine names for the owner's decision: its suspension is held (#328).
      const turn = input.turns.get(attempt.taskId);
      state = 'awaiting-confirmation';
      at = turn?.endedAt ?? turn?.startedAt ?? attempt.startedAt;
    } else {
      ({ state, at, stop, unrecorded, turnEnded } = activeStateOf(
        attempt,
        input.turns.get(attempt.taskId),
      ));
      // At most one item per Task: one the Engine already has (a hold) stands for it.
      if ((state === 'stopped' || state === 'outcome-unknown') && !named.has(attempt.taskId)) {
        attention.push(
          attemptItem(
            { kind: 'task', taskId: attempt.taskId, title: attempt.taskTitle },
            attempt.step.title,
            state,
            stop,
          ),
        );
      }
    }

    works.push({
      taskId: attempt.taskId,
      taskTitle: attempt.taskTitle,
      step: { ...attempt.step },
      attempt: attempt.attempt,
      state,
      needsOwner:
        state === 'awaiting-confirmation' ||
        state === 'waiting-for-owner' ||
        state === 'stopped' ||
        state === 'outcome-unknown',
      actor: { ...attempt.actor },
      activityAt: at,
      ...(answer
        ? {
            answer: {
              state: answer.state,
              decision: answer.decision,
              ...(answer.reason ? { reason: answer.reason } : {}),
            },
          }
        : {}),
      ...(attempt.sessionId ? { sessionId: attempt.sessionId } : {}),
      ...(stop ? { stop } : {}),
      ...(unrecorded ? { unrecorded } : {}),
      ...(turnEnded ? { turnEnded } : {}),
    });
  }

  for (const attempt of input.ownerAttempts ?? []) {
    works.push({
      taskId: attempt.taskId,
      taskTitle: attempt.taskTitle,
      step: { ...attempt.step },
      attempt: attempt.attempt,
      state: 'owner-working',
      needsOwner: false,
      actor: { actorId: attempt.actorId },
      activityAt: attempt.startedAt,
    });
  }

  return { works, attention };
}
