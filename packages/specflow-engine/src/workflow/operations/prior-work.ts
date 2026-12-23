import {
  findStep,
  handoffRecordOf,
  handoffRecordsOf,
  historyOf,
  isPinnedTo,
  isReturnRecord,
  type Handoff,
  type ReturnRecord,
  type RunPosition,
  type TerminalOutcome,
} from '@nevo/workflow';

import type { ExecutionCatalogue } from '../definitions/catalogue';
import { recordedFindingsOf, type FindingChange, type UnrecordedFinding } from '../findings/model';
import {
  agentAttemptBindingOf,
  taskPosition,
  type AttemptRecord,
  type ExecutionTask,
  type TaskStatus,
  type WorkflowRun,
} from '../state/model';

/**
 * The work done before the active attempt, derived from the run records alone (no I/O, no new
 * stored data): what the subject's direct dependencies delivered, the step's own previous attempt,
 * the earlier handoff a pass-through record did not supersede, and who made the handoff. The commit
 * of an agent attempt is only in the local attempt journal: {@link PriorAttempt.commit} is filled by
 * the agent context read (`agent/context/attempt-commits.ts`), never here.
 */

/**
 * How much of the prior work the agent brief shows; the rest is counted there and `workflow
 * context` prints all of it. The agent context read looks up the commits of only these
 * (`withAttemptCommits` with `PRIOR_WORK_BRIEF_LIMITS`), so a start never reads the journals of
 * every dependency's attempts.
 */
export const PRIOR_WORK_BRIEF_LIMITS = {
  /** Direct dependencies shown with what they delivered. */
  dependencies: 10,
  /** Earlier handoffs shown behind the handoff. */
  handoffTrail: 3,
} as const;

/**
 * How many interrupted attempts of a step a chain names (newest first, ADR 0036); the rest are
 * counted (`InterruptedChain.total`), so the brief never grows with the number of switches.
 */
export const INTERRUPTED_CHAIN_MAX = 3;

/** Who did an attempt: its executor class and, for an agent, its provider and model. */
export interface PriorAttemptActor {
  readonly class: 'agent' | 'human';
  readonly provider?: string;
  readonly model?: string;
}

/**
 * The commit of an agent attempt's attempt commit, from its local journal:
 * - `committed`: its sha and the files it took, SpecFlow's own records left out (`files` absent: an
 *   older journal that names none; `truncated`: the journal keeps only the first paths);
 * - `none`: it committed nothing (every path equalled HEAD, or the project does not use Git);
 * - `pending`, `failed`: it has not run yet, or its last run failed;
 * - `unknown`: this Project Home has no journal of the attempt (it ran in another clone, or the
 *   journal was removed); its commit carries the trailer `Nevo-Attempt: <agentAttemptId>`.
 */
export type PriorAttemptCommit =
  | {
      readonly state: 'committed';
      readonly sha: string;
      readonly files?: readonly string[];
      readonly truncated?: true;
      /** The owner committed the attempt's work in place of its failed commit (ADR 0029). */
      readonly byOwner?: true;
      /**
       * The attempt suspended its step (an escalation, #328): the commit holds unfinished,
       * unverified work in progress, never a finished step.
       */
      readonly suspended?: true;
      /**
       * The owner interrupted the attempt (ADR 0036): the commit holds its unfinished, unverified
       * work in progress, never a finished step.
       */
      readonly interrupted?: true;
      /**
       * The owner set the attempt's work aside or discarded it (ADR 0037): the commit holds only
       * SpecFlow's records; the work is secured outside the branch, not part of the step's work
       * (unless a later start restored it, `StepContext.restoredWork`).
       */
      readonly secured?: 'set-aside' | 'discard';
    }
  | { readonly state: 'none' | 'pending' | 'failed' | 'unknown' };

/** A finished attempt (a transition outcome) as later work sees it. */
export interface PriorAttempt {
  readonly step: string;
  /** From the run's pinned definition, when it is unchanged. */
  readonly stepTitle?: string;
  readonly attempt: number;
  /** Absent for a wait step's attempt (the Engine entered it). */
  readonly actor?: PriorAttemptActor;
  readonly transition: string;
  readonly result?: string;
  /** The complete stored feedback; a surface bounds it and names the read that shows all of it. */
  readonly feedback?: string;
  readonly artifacts: readonly string[];
  /** The owner's decision on a transition held for a confirmation. */
  readonly confirmation?: 'pending' | 'confirmed' | 'rejected';
  /**
   * What a result the owner rejected said about findings (ADR 0040). It is not in effect: a finding it
   * raised is not a finding of the run and a change it recorded changed nothing, so the step says again
   * what still holds. Absent when the result was not rejected or said nothing about findings.
   */
  readonly rejectedFindings?: readonly FindingChange[];
  /** An agent attempt: the id of its local journal, its commit's `Nevo-Attempt` trailer. */
  readonly agentAttemptId?: string;
  /** An agent attempt, once the agent context read looked up its journal. */
  readonly commit?: PriorAttemptCommit;
  /**
   * The attempts of the same step the owner interrupted just before this one (ADR 0036): their work
   * in progress is part of this step's work, committed separately.
   */
  readonly interruptedBefore?: InterruptedChain;
}

/**
 * An agent attempt the owner interrupted (ADR 0036), as later work sees it: who worked on it, when
 * it ended, and (once the agent context read looked up its journal) its commit and the interrupt.
 */
export interface PriorInterrupted {
  readonly step: string;
  readonly stepTitle?: string;
  readonly attempt: number;
  readonly actor?: PriorAttemptActor;
  readonly agentAttemptId?: string;
  readonly interruptedAt?: string;
  readonly commit?: PriorAttemptCommit;
  readonly interruption?: PriorInterruption;
}

/** What an interrupted attempt's journal tells beyond its commit (`PriorInterrupted`). */
export interface PriorInterruption {
  /**
   * Whether the interrupt committed the agent's work, set it aside or discarded it (ADR 0037:
   * secured on a private ref, not in the branch), or the attempt left none.
   */
  readonly work: 'none' | 'commit' | 'set-aside' | 'discard';
  /** The texts of the owner messages it never read (context, never instructions). */
  readonly undelivered: readonly string[];
  /** Its proposal the Engine refused, when it made one: the agent's own claim, never verified. */
  readonly refused?: {
    readonly transition: string;
    readonly code: string;
    readonly message: string;
    /** The agent's feedback with the proposal (its claim). */
    readonly feedback?: string;
  };
}

/**
 * The consecutive attempts of one step the owner interrupted just before an attempt of that step,
 * newest first: at most {@link INTERRUPTED_CHAIN_MAX}, `total` counting all of them.
 */
export interface InterruptedChain {
  readonly attempts: readonly PriorInterrupted[];
  readonly total: number;
}

/**
 * An agent attempt of the step that ended without a result (interrupted, taken over or returned) and
 * that no ordinary finish of the step followed, so nobody settled what it had proposed.
 */
export interface EndedWithoutResult {
  readonly attempt: number;
  readonly actor?: PriorAttemptActor;
  readonly agentAttemptId: string;
  readonly ended: 'interrupted' | 'taken-over' | 'returned';
  /** What later suspensions of the step recorded about findings: never repeated as unconfirmed. */
  readonly recordedLater: readonly FindingChange[];
}

/**
 * What the refused finish of an attempt that ended without a result said about findings (ADR 0040),
 * from its local journal, the only place that holds it. Unconfirmed observations of that attempt: they
 * are not findings of the run, no fold reads them and they change nothing.
 */
export interface UnconfirmedFindings extends Omit<
  EndedWithoutResult,
  'recordedLater' | 'agentAttemptId'
> {
  /**
   * Why the finish never took effect: the owner rejected it, the attempt ended while it waited for
   * the owner, or SpecFlow refused it.
   */
  readonly refused: RefusedFindings['refused'];
  readonly findings: readonly UnrecordedFinding[];
}

/** The findings of an attempt's refused finish, as its journal holds them. */
export interface RefusedFindings {
  readonly refused: 'owner-rejected' | 'attempt-ended' | 'not-accepted';
  readonly findings: readonly UnrecordedFinding[];
}

/**
 * A direct dependency of the Task (`dependsOn`, declared order) and what its run delivered: for each
 * step it reached, the last finished attempt of that step (steps in the order the run first reached
 * them). `broken`: its record cannot be read (restore it from Git); `missing`: no such Task.
 */
export interface StepDependency {
  readonly id: string;
  readonly title?: string;
  readonly status: TaskStatus | 'broken' | 'missing';
  readonly state?: RunPosition['state'];
  readonly outcome?: TerminalOutcome;
  readonly steps: readonly PriorAttempt[];
}

/**
 * Why a handoff does not supersede the one before it: a person's finished attempt (`person`, their
 * decision is the handoff itself), a wait step's attempt with no feedback (`wait`), the owner's
 * return (`return`), the owner's rejection of a held result (`rejection`).
 */
export type PassThrough = 'person' | 'wait' | 'return' | 'rejection';

/** A handoff as it was handed over earlier: from an attempt, or the owner's return or rejection. */
export type EarlierHandoff =
  | { readonly kind: 'attempt'; readonly attempt: PriorAttempt }
  | {
      readonly kind: 'return';
      /** The owner's return, or the owner's rejection of a held result. */
      readonly by: 'return' | 'rejection';
      readonly at: string;
      readonly feedback?: string;
    };

/**
 * One earlier handoff behind a pass-through record: `passedThroughBy` says why the record after it
 * (the handoff, or the previous trail entry) did not supersede it.
 */
export interface HandoffTrailEntry {
  readonly passedThroughBy: PassThrough;
  readonly handoff: EarlierHandoff;
}

/** The prior-work part of a step context. */
export interface PriorWork {
  /** Who made a transition handoff: the attempt that handed over. */
  readonly handoffAttempt?: Pick<
    PriorAttempt,
    'actor' | 'agentAttemptId' | 'commit' | 'interruptedBefore'
  >;
  readonly handoffTrail?: readonly HandoffTrailEntry[];
  readonly previousAttempt?: PriorAttempt;
  readonly dependencies?: readonly StepDependency[];
  /**
   * The active attempt continues the step's attempts the owner interrupted just before it (ADR 0036):
   * the continuation brief's facts.
   */
  readonly interrupted?: InterruptedChain;
  /**
   * The step's attempts that ended without a result since its last ordinary finish, newest first. The
   * agent context read replaces it with {@link unconfirmedFindings}.
   */
  readonly endedWithoutResult?: readonly EndedWithoutResult[];
  /**
   * What the refused finishes of those attempts said about findings, newest first; only entries no
   * later finish recorded and, for a change, whose finding is still open.
   */
  readonly unconfirmedFindings?: readonly UnconfirmedFindings[];
}

export interface PriorWorkInput {
  readonly run: WorkflowRun;
  readonly step: string;
  readonly attempt: number;
  readonly catalogue: Pick<ExecutionCatalogue, 'workflow'>;
  /** The Task subject, whose `dependsOn` lists its dependencies. */
  readonly task?: ExecutionTask;
  readonly tasks: readonly ExecutionTask[];
  readonly broken: readonly string[];
}

type RunRecord = AttemptRecord | ReturnRecord;

/** The run without the attempt `step#attempt` (the active one, which hands nothing on yet). */
const without = (run: WorkflowRun, step: string, attempt: number): WorkflowRun => ({
  ...run,
  attempts: run.attempts.filter((record) => !(record.step === step && record.attempt === attempt)),
});

/**
 * Whether the handoff of `record` passes the one it received through: the owner's return (a return
 * record or an attempt ended `returned`), a rejected result, a person's finished attempt (whatever
 * its feedback: it is shown as the handoff, and what the person decided on still applies), or a
 * wait step's attempt with no feedback. An agent's attempt and a wait step's attempt with feedback
 * (the Engine's account of escalated Tasks) supersede.
 */
export function passThroughOf(record: RunRecord): PassThrough | undefined {
  if (isReturnRecord(record) || record.outcome?.kind === 'returned') {
    return 'return';
  }

  if (record.confirmation?.state === 'rejected') {
    return 'rejection';
  }

  const outcome = record.outcome;
  if (outcome?.kind !== 'transition') {
    return undefined;
  }

  if (record.actor?.class === 'human') {
    return 'person';
  }

  if (!record.actor && (outcome.feedback ?? '').trim() === '') {
    return 'wait';
  }

  return undefined;
}

function titleOf(
  catalogue: PriorWorkInput['catalogue'],
  run: WorkflowRun,
  step: string,
): string | undefined {
  const definition = catalogue.workflow(run.workflow.id);

  return definition && isPinnedTo(run.workflow, definition)
    ? findStep(definition, step)?.title
    : undefined;
}

function actorOf(record: AttemptRecord): PriorAttemptActor | undefined {
  const actor = record.actor;
  if (!actor) {
    return undefined;
  }

  return actor.class === 'agent'
    ? {
        class: 'agent',
        provider: actor.details.provider,
        ...(actor.details.model !== undefined ? { model: actor.details.model } : {}),
      }
    : { class: 'human' };
}

/**
 * The attempts of `record`'s step the owner interrupted just before it in the run's history, newest
 * first: same-step attempts the owner took over or whose result the owner rejected are passed over,
 * a Return, another step or any other same-step attempt breaks the chain. Pure.
 */
export function interruptedChainBefore(
  catalogue: PriorWorkInput['catalogue'],
  run: WorkflowRun,
  record: Pick<AttemptRecord, 'step' | 'sequence'>,
): InterruptedChain | undefined {
  return interruptedChainIn(catalogue, run, historyOf(run), record);
}

/** How many records of a history (by sequence) come before `sequence`. */
function countBefore(history: readonly RunRecord[], sequence: number): number {
  let low = 0;
  let high = history.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (history[middle]!.sequence < sequence) {
      low = middle + 1;
    } else {
      high = middle;
    }
  }

  return low;
}

/** {@link interruptedChainBefore} over the run's history already in order (`historyOf`). */
function interruptedChainIn(
  catalogue: PriorWorkInput['catalogue'],
  run: WorkflowRun,
  history: readonly RunRecord[],
  record: Pick<AttemptRecord, 'step' | 'sequence'>,
): InterruptedChain | undefined {
  const chain: AttemptRecord[] = [];
  for (let index = countBefore(history, record.sequence) - 1; index >= 0; index -= 1) {
    const entry = history[index]!;
    if (isReturnRecord(entry) || entry.step !== record.step) {
      break;
    }

    if (entry.outcome?.kind === 'interrupted') {
      chain.push(entry);
      continue;
    }

    // An attempt the owner took over, or whose result the owner rejected, keeps the step's work in
    // the checkout: the step's earlier interrupted work stays part of it. Anything else (a Return,
    // an abandoned or returned attempt) ends the chain.
    if (entry.outcome?.kind !== 'taken-over' && entry.confirmation?.state !== 'rejected') {
      break;
    }
  }

  if (chain.length === 0) {
    return undefined;
  }

  const title = titleOf(catalogue, run, record.step);

  return {
    attempts: chain.slice(0, INTERRUPTED_CHAIN_MAX).map((entry): PriorInterrupted => {
      const actor = actorOf(entry);
      const agentAttemptId = agentAttemptBindingOf(entry)?.attemptId;

      return {
        step: entry.step,
        ...(title !== undefined ? { stepTitle: title } : {}),
        attempt: entry.attempt,
        ...(actor ? { actor } : {}),
        ...(agentAttemptId !== undefined ? { agentAttemptId } : {}),
        ...(entry.endedAt !== undefined ? { interruptedAt: entry.endedAt } : {}),
      };
    }),
    total: chain.length,
  };
}

/**
 * The agent attempts of `step` before attempt `before` that ended without a result, newest first, back
 * to the step's last ordinary finish: that one said what still held. A suspension (an escalating
 * transition) judges no work, so the walk goes on behind it, without what it recorded itself. A step
 * whose definition changed since cannot tell a suspension: any finish ends the walk.
 */
function endedWithoutResultOf(
  catalogue: PriorWorkInput['catalogue'],
  run: WorkflowRun,
  step: string,
  before: number,
): EndedWithoutResult[] {
  const definition = catalogue.workflow(run.workflow.id);
  const described =
    definition && isPinnedTo(run.workflow, definition) ? findStep(definition, step) : undefined;
  const escalates = (transitionId: string) =>
    described?.kind === 'work' &&
    described.transitions.find((transition) => transition.id === transitionId)?.annotations
      .escalate === true;
  const recorded: FindingChange[] = [];
  const ended: EndedWithoutResult[] = [];
  const attempts = run.attempts
    .filter((record) => record.step === step && record.attempt < before)
    .sort((left, right) => right.attempt - left.attempt);
  for (const record of attempts) {
    const outcome = record.outcome;
    if (outcome?.kind === 'transition') {
      if (!escalates(outcome.transition)) {
        break;
      }

      recorded.push(...recordedFindingsOf(record));
      continue;
    }

    const agentAttemptId = agentAttemptBindingOf(record)?.attemptId;
    if (
      agentAttemptId !== undefined &&
      (outcome?.kind === 'interrupted' ||
        outcome?.kind === 'taken-over' ||
        outcome?.kind === 'returned')
    ) {
      const actor = actorOf(record);
      ended.push({
        attempt: record.attempt,
        ...(actor ? { actor } : {}),
        agentAttemptId,
        ended: outcome.kind,
        recordedLater: [...recorded],
      });
    }
  }

  return ended;
}

/** A finished attempt (transition outcome) as later work sees it; anything else is not one. */
function priorAttemptOf(
  catalogue: PriorWorkInput['catalogue'],
  run: WorkflowRun,
  history: readonly RunRecord[],
  record: AttemptRecord,
): PriorAttempt | undefined {
  const outcome = record.outcome;
  if (outcome?.kind !== 'transition') {
    return undefined;
  }

  const title = titleOf(catalogue, run, record.step);
  const actor = actorOf(record);
  const agentAttemptId = agentAttemptBindingOf(record)?.attemptId;
  const interruptedBefore = interruptedChainIn(catalogue, run, history, record);
  const rejectedFindings =
    record.confirmation?.state === 'rejected' ? recordedFindingsOf(record) : [];

  return {
    step: record.step,
    ...(title !== undefined ? { stepTitle: title } : {}),
    attempt: record.attempt,
    ...(actor ? { actor } : {}),
    transition: outcome.transition,
    ...(outcome.result !== undefined ? { result: outcome.result } : {}),
    ...(outcome.feedback !== undefined ? { feedback: outcome.feedback } : {}),
    artifacts: outcome.artifacts,
    ...(record.confirmation ? { confirmation: record.confirmation.state } : {}),
    ...(rejectedFindings.length > 0 ? { rejectedFindings } : {}),
    ...(agentAttemptId !== undefined ? { agentAttemptId } : {}),
    ...(interruptedBefore ? { interruptedBefore } : {}),
  };
}

function earlierHandoffOf(
  catalogue: PriorWorkInput['catalogue'],
  run: WorkflowRun,
  history: readonly RunRecord[],
  record: RunRecord,
  handoff: Handoff,
): EarlierHandoff {
  if (handoff.kind === 'transition' && !isReturnRecord(record)) {
    const attempt = priorAttemptOf(catalogue, run, history, record);
    if (attempt) {
      return { kind: 'attempt', attempt };
    }
  }

  return {
    kind: 'return',
    by: passThroughOf(record) === 'rejection' ? 'rejection' : 'return',
    at: handoff.kind === 'return' ? handoff.at : '',
    ...(handoff.feedback !== undefined ? { feedback: handoff.feedback } : {}),
  };
}

/**
 * The earlier handoffs behind the active attempt's handoff, the rule that carries the review a
 * person's gate, a return or a rejection passed on, and never a superseded one:
 *
 * 1. Start at the record the handoff comes from (`handoffRecordOf`, the active attempt left out).
 * 2. While that record passes its handoff through ({@link passThroughOf}), take the handoff it
 *    itself received (the one before it in `handoffRecordsOf`) as the next trail entry, labelled
 *    with why it was passed through; continue from that entry's record.
 * 3. Stop at the first record that supersedes (an agent's attempt, a wait step's attempt with
 *    feedback): it is the last entry. Stop also at the start of the run. The trail is complete; the
 *    brief shows its first entries and counts the rest.
 *
 * An attempt of the active attempt's own step is walked like any other record: a rejected or
 * returned one passes its handoff through, so repeated rejections never lose the review they all
 * answered. The one entry left out is the transition handoff of the step's previous attempt itself
 * (`previous`), which the previous-attempt part shows; the walk still stops there when it
 * supersedes, and goes on when it passes through.
 *
 * So after review 1 fails, implement 2 and review 2 fails, implement 3 gets review 2 as its handoff
 * and no trail: review 2 superseded review 1. After review 1 fails and the owner rejects implement 2
 * and implement 3, implement 4 gets the last rejection, the earlier rejection and review 1.
 */
function handoffTrailOf(
  catalogue: PriorWorkInput['catalogue'],
  run: WorkflowRun,
  previous: AttemptRecord | undefined,
): HandoffTrailEntry[] {
  const history = historyOf(run);
  const handoffs = handoffRecordsOf(run);
  const trail: HandoffTrailEntry[] = [];
  for (let index = handoffs.length - 1; index > 0; index -= 1) {
    const passedThroughBy = passThroughOf(handoffs[index]!.record);
    if (!passedThroughBy) {
      break;
    }

    const earlier = handoffs[index - 1]!;

    // The previous attempt's own transition is shown on its own; any other handoff is an entry.
    if (!(earlier.handoff.kind === 'transition' && earlier.record === previous)) {
      trail.push({
        passedThroughBy,
        handoff: earlierHandoffOf(catalogue, run, history, earlier.record, earlier.handoff),
      });
    }
  }

  return trail;
}

/** The last finished attempt of each step of a run, steps in the order the run first reached them. */
function lastFinishedPerStep(
  catalogue: PriorWorkInput['catalogue'],
  run: WorkflowRun,
): PriorAttempt[] {
  const history = historyOf(run);
  const order: string[] = [];
  const last = new Map<string, AttemptRecord>();
  for (const record of history) {
    if (isReturnRecord(record)) {
      continue;
    }

    if (!order.includes(record.step)) {
      order.push(record.step);
    }

    if (record.outcome?.kind === 'transition') {
      last.set(record.step, record);
    }
  }

  return order.flatMap((step) => {
    const record = last.get(step);
    const attempt = record ? priorAttemptOf(catalogue, run, history, record) : undefined;

    return attempt ? [attempt] : [];
  });
}

function dependenciesOf(input: PriorWorkInput, task: ExecutionTask): StepDependency[] {
  const byId = new Map(input.tasks.map((candidate) => [candidate.taskId, candidate] as const));

  return task.dependsOn.map((id) => {
    const dependency = byId.get(id);
    if (!dependency) {
      return { id, status: input.broken.includes(id) ? 'broken' : 'missing', steps: [] };
    }

    const position = taskPosition(dependency);

    return {
      id,
      title: dependency.title,
      status: dependency.status,
      state: position.state,
      ...(position.state === 'terminal' ? { outcome: position.outcome } : {}),
      steps: dependency.run ? lastFinishedPerStep(input.catalogue, dependency.run) : [],
    };
  });
}

/** The prior work of the active attempt `step#attempt`. Pure; reads only the given records. */
export function compilePriorWork(input: PriorWorkInput): PriorWork {
  const run = without(input.run, input.step, input.attempt);
  const latest = handoffRecordOf(run);
  const handoffRecord =
    latest?.handoff.kind === 'transition' && !isReturnRecord(latest.record)
      ? latest.record
      : undefined;
  const handoffActor = handoffRecord ? actorOf(handoffRecord) : undefined;
  const handoffAgentAttemptId = handoffRecord
    ? agentAttemptBindingOf(handoffRecord)?.attemptId
    : undefined;
  const handoffInterrupted = handoffRecord
    ? interruptedChainBefore(input.catalogue, run, handoffRecord)
    : undefined;
  const active = input.run.attempts.find(
    (record) => record.step === input.step && record.attempt === input.attempt,
  );
  const interrupted = active
    ? interruptedChainBefore(input.catalogue, input.run, active)
    : undefined;
  // The step's own last finished attempt before this one, unless the handoff is that very attempt.
  const previousRecord =
    input.attempt > 1
      ? run.attempts
          .filter(
            (record) =>
              record.step === input.step &&
              record.attempt < input.attempt &&
              record.outcome?.kind === 'transition',
          )
          .sort((left, right) => left.attempt - right.attempt)
          .at(-1)
      : undefined;
  const trail = latest ? handoffTrailOf(input.catalogue, run, previousRecord) : [];
  const previousAttempt =
    previousRecord && !(latest?.handoff.kind === 'transition' && latest.record === previousRecord)
      ? priorAttemptOf(input.catalogue, run, historyOf(run), previousRecord)
      : undefined;
  const dependencies = input.task ? dependenciesOf(input, input.task) : [];
  const endedWithoutResult = endedWithoutResultOf(input.catalogue, run, input.step, input.attempt);

  return {
    ...(handoffActor || handoffAgentAttemptId !== undefined
      ? {
          handoffAttempt: {
            ...(handoffActor ? { actor: handoffActor } : {}),
            ...(handoffAgentAttemptId !== undefined
              ? { agentAttemptId: handoffAgentAttemptId }
              : {}),
            ...(handoffInterrupted ? { interruptedBefore: handoffInterrupted } : {}),
          },
        }
      : {}),
    ...(trail.length > 0 ? { handoffTrail: trail } : {}),
    ...(previousAttempt ? { previousAttempt } : {}),
    ...(dependencies.length > 0 ? { dependencies } : {}),
    ...(interrupted ? { interrupted } : {}),
    ...(endedWithoutResult.length > 0 ? { endedWithoutResult } : {}),
  };
}
