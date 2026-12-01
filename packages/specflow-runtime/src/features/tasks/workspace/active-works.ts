import { agentAttemptBindingOf, type AttentionItem } from '@nevo/specflow-engine';
import type { ActiveWork, WorkspaceAttention } from '@nevo/specflow-contracts/specs/workspace';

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
  readonly actor: ActiveWork['actor'];
  readonly sessionId?: string;
  readonly startedAt: string;
  readonly endedAt?: string;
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
  readonly turn: 'working' | 'stopping' | 'unknown' | 'ended' | 'session-missing';
  readonly applying?: boolean;
  /** When the current Turn was bound (it started). */
  readonly startedAt: string;
  /** When the current Turn ended, once it has. */
  readonly endedAt?: string;
}

/** The Runtime's reading of a Task's open agent attempt; `undefined` when it knows none. */
export type AgentTurnActivitySource = (subject: {
  readonly kind: 'task';
  readonly specId: string;
  readonly taskId: string;
}) => Promise<AgentTurnActivity | undefined>;

/** The attention code of a Task whose agent attempt is interrupted (the owner decides). */
export const ATTEMPT_INTERRUPTED = 'attempt-interrupted';

/**
 * The open agent attempts of the reading's Tasks (Task id order): a run active at a step an agent
 * works on, or waiting for the owner's confirmation of an agent's result. A Task whose pinned
 * workflow changed has none (nothing of its run is interpreted). Pure.
 */
export function openAgentAttemptsOf(
  basis: Pick<InspectionBasis, 'reading' | 'catalogue'>,
): OpenAgentAttempt[] {
  const attempts: OpenAgentAttempt[] = [];
  for (const entry of basis.reading.inspection.tasks) {
    const run = entry.record.run;
    const position = run?.position;
    // A changed workflow is its own attention item (`definition-changed`): its run is not read.
    if (
      !run ||
      entry.definitionChanged ||
      (position?.state !== 'active' && position?.state !== 'awaiting-confirmation')
    ) {
      continue;
    }

    const record = run.attempts.find(
      (candidate) => candidate.step === position.step && candidate.attempt === position.attempt,
    );
    const actor = record?.actor;
    if (!record || actor?.class !== 'agent') {
      continue;
    }

    const title = workflowOf(basis.catalogue, entry)?.steps.find(
      (step) => step.id === position.step,
    )?.title;
    const effort = agentAttemptBindingOf(record)?.launch?.effort;
    const { details } = actor;
    attempts.push({
      taskId: entry.record.taskId,
      taskTitle: entry.record.title,
      step: { id: position.step, title: title ?? position.step },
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
    });
  }

  return attempts;
}

/**
 * Where an active agent attempt stands, from its Turn: `working` while the Turn runs or its
 * proposed result is applied (and when the Runtime cannot read the Turn: nothing says it stopped),
 * `stopping` once the owner stopped it, else `interrupted`: the Turn ended without a result that
 * moved the run, it never got its Session, or SpecFlow cannot tell whether its process still runs
 * (the owner continues, takes over, returns or checks the outcome). With the time that state began.
 */
function activeStateOf(
  attempt: OpenAgentAttempt,
  turn: AgentTurnActivity | undefined,
): { readonly state: ActiveWork['state']; readonly at: string } {
  const current =
    turn?.step === attempt.step.id && turn.attempt === attempt.attempt ? turn : undefined;
  if (!current) {
    return { state: 'working', at: attempt.startedAt };
  }

  switch (current.turn) {
    case 'working':
      return { state: 'working', at: current.startedAt };
    case 'stopping':
      return { state: 'stopping', at: current.startedAt };
    case 'ended':
      return current.applying
        ? { state: 'working', at: current.endedAt ?? current.startedAt }
        : { state: 'interrupted', at: current.endedAt ?? current.startedAt };
    case 'unknown':
    case 'session-missing':
      return { state: 'interrupted', at: current.startedAt };
  }
}

/** The Requires attention item of an interrupted attempt, on its Task. */
function interruptedItem(attempt: OpenAgentAttempt): WorkspaceAttention {
  return {
    id: `task-attention.${attempt.taskId}`,
    kind: 'task',
    title: attempt.taskTitle,
    targetId: attempt.taskId,
    priority: 'normal',
    reason:
      'The agent stopped without a result: continue it, take it over or return the step on the Task.',
    code: ATTEMPT_INTERRUPTED,
    stepTitle: attempt.step.title,
    actor: 'owner',
  };
}

/**
 * The Tasks' active works and the attention items their state adds, from ONE reading: its open
 * agent attempts and its attention projection, with the Runtime's reading of each active attempt's
 * Turn. One entry per Task, in Task id order (the workspace composition orders them):
 *
 * - an attempt whose result waits for the owner is listed exactly when the attention projection has
 *   its Task's `awaiting-confirmation` item (the Engine lists none for a Task that is not open);
 * - an active attempt is `working`, `stopping` or `interrupted` ({@link activeStateOf}); each
 *   interrupted one adds its Task's `attempt-interrupted` item, unless the Engine has an item on
 *   that Task already (a hold): at most one item per Task, and the Task always has one.
 *
 * `waiting-for-owner` is the Sessions' fact, applied where the workspace composes both. Pure.
 */
export function activeWorksOf(input: {
  readonly attempts: readonly OpenAgentAttempt[];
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
    if (attempt.position === 'awaiting-confirmation') {
      if (!confirming.has(attempt.taskId)) {
        continue;
      }

      state = 'awaiting-confirmation';
      at = attempt.endedAt ?? attempt.startedAt;
    } else {
      ({ state, at } = activeStateOf(attempt, input.turns.get(attempt.taskId)));
      // At most one item per Task: one the Engine already has (a hold) stands for it.
      if (state === 'interrupted' && !named.has(attempt.taskId)) {
        attention.push(interruptedItem(attempt));
      }
    }

    works.push({
      taskId: attempt.taskId,
      taskTitle: attempt.taskTitle,
      step: { ...attempt.step },
      attempt: attempt.attempt,
      state,
      needsOwner: state === 'awaiting-confirmation' || state === 'interrupted',
      actor: { ...attempt.actor },
      activityAt: at,
      ...(attempt.sessionId ? { sessionId: attempt.sessionId } : {}),
    });
  }

  return { works, attention };
}
