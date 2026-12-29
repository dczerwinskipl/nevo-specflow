import type { ContinuationDecision } from '../continuation/resolve';
import type { WorkflowDefinition } from '../definitions/model';
import { findingDecisionsOf, isResultInEffect } from '../findings/fold';
import { runFindingSignals } from '../findings/read';
import { lastReturn, returnsToOwner } from '../findings/signals';
import { continuationOf } from '../operations/advance';
import { pinnedDefinitionIfUnchanged } from '../operations/loaded-execution';
import type { StartBlocker } from '../operations/start-blockers';
import {
  newestSequence,
  subjectKey,
  taskPosition,
  type ExecutionTask,
  type WorkflowRun,
  type WorkflowSubject,
} from '../state/model';
import { answerOf, awaitedAttemptOf } from '../operations/result-answers';
import { isTaskClosed } from '../tasks/tasks';
import { openAgentAttemptsOf, type AutomationReading, type OpenAgentAttempt } from './read';
import { isNotCarriedOut, requestScopeOf } from './requests';

/**
 * Why nothing starts, or a Task is left to a person. `agent-ended`: the Turn of an open attempt ended
 * without a result; the Runtime knows how. The contracts describe each (`AUTOMATION_CAUSES`).
 */
export type AutomationCause =
  | 'agent-asks'
  | 'agent-ended'
  | 'agent-outcome-unknown'
  | 'attempt-commit-pending'
  | 'attempt-commit-failed'
  | 'held-suspension'
  | 'decision-request'
  | 'decision-not-carried-out'
  | 'notes-unreadable'
  | 'awaiting-confirmation'
  | 'answer-saved'
  | 'tasks-need-you'
  | 'context-awaited'
  | 'findings-repeat'
  | 'started-repeatedly'
  | 'owner-action'
  | 'human-step'
  | 'person-working'
  | 'agent-not-chosen'
  | 'session-unavailable'
  | 'gates-unsatisfied'
  | 'context-unresolved'
  | 'dependency-unsatisfiable'
  | 'definition'
  | 'task-draft'
  | 'task-on-hold'
  | 'task-broken';

export interface AutomationStanding {
  readonly kind: 'running' | 'waiting' | 'stopped' | 'finished' | 'cannot-go-on';
  readonly cause?: AutomationCause;
  /** The note, attempt or Task the cause is about, so that two of one kind are told apart. */
  readonly source?: string;
}

/** A Task left to a person, and why. */
export interface AutomationNeed {
  readonly taskId: string;
  readonly cause: AutomationCause;
  readonly source?: string;
}

/** What automation may start. */
export interface AutomationScope {
  /** In the order they are started for the first time. */
  readonly tasks: readonly string[];
  readonly specificationSteps: readonly string[];
}

/** Where the agent of an open attempt is. Only the Runtime knows it. */
export type AutomationTurn = 'working' | 'asks' | 'ended' | 'unknown';

export interface AutomationInput {
  readonly reading: AutomationReading;
  readonly scope: AutomationScope;
  /** By attempt id; an attempt that is not in it is `unknown`. */
  readonly turns: ReadonlyMap<string, AutomationTurn>;
  /** The attempts automation started, by the sequence they have in their run. */
  readonly started: readonly {
    readonly subject: WorkflowSubject;
    readonly step: string;
    readonly sequence: number;
  }[];
  /** Tasks whose start needs the owner, found when the start was prepared. */
  readonly leftToOwner?: ReadonlyMap<string, 'agent-not-chosen' | 'session-unavailable'>;
  /** Tasks whose own agent cannot start now: they and their dependents are passed over, no others. */
  readonly passedOver?: ReadonlySet<string>;
}

/** The next start. */
export interface AutomationStart {
  readonly subject: WorkflowSubject;
  readonly step: string;
  readonly kind: 'continue' | 'first';
  /** The newest history entry of the run before the start: the attempt it makes has a higher one. */
  readonly after: number;
}

/** A decision of the owner that an agent of its own carries out before anything else starts. */
export interface AutomationCarryOut {
  readonly noteId: string;
  readonly decisionId: string;
}

/** At most one of `next` and `carryOut`. */
export interface AutomationDecision {
  readonly next?: AutomationStart;
  readonly carryOut?: AutomationCarryOut;
  readonly standing: AutomationStanding;
  /** Tasks left to a person while the others go on. */
  readonly needsYou: readonly AutomationNeed[];
  /** The Tasks automation will start and that could start now, in their order. */
  readonly queued: readonly string[];
  /** Tasks that were not chosen and that open chosen Tasks need, also indirectly. */
  readonly missing: readonly string[];
}

type Hold = Pick<AutomationNeed, 'cause' | 'source'>;

/**
 * What automation of a Specification does now, from one reading. Pure.
 *
 * What concerns the Specification or the shared checkout holds everything. What concerns one Task holds
 * that Task and those that depend on it. Otherwise a decision nobody else carries out comes first, then
 * the next automatic step of a started Task, then the first start of a chosen Task. It knows verdicts, dependencies and automatic
 * transitions only, never the name of a step or a result.
 */
export function decideAutomation(input: AutomationInput): AutomationDecision {
  const { reading, scope } = input;
  const tasks = new Map(
    reading.inspection.tasks.map(({ record }) => [record.taskId, record] as const),
  );
  const broken = new Set(reading.inspection.brokenTasks);
  const chosen = scope.tasks.filter((taskId) => {
    const task = tasks.get(taskId);

    return broken.has(taskId) || (task !== undefined && !isTaskClosed(task));
  });

  const requests = requestHolds(reading, (taskId) => tasks.has(taskId) || broken.has(taskId));
  const dependencies = (taskId: string) => tasks.get(taskId)?.dependsOn ?? [];
  const holds = new Map<string, Hold>();
  // Held until their saved answer was applied; nobody has to do anything.
  const answered = new Map<string, string>();
  for (const taskId of chosen) {
    const task = tasks.get(taskId);
    const saved = task?.run && savedAnswerOf(reading, task.run);
    if (saved && !requests.tasks.has(taskId)) {
      answered.set(taskId, saved);
      continue;
    }

    const hold =
      requests.tasks.get(taskId) ??
      (task === undefined ? { cause: 'task-broken' as const } : taskHold(input, task));
    if (hold) {
      holds.set(taskId, hold);
    }
  }

  // A request holds the dependents also when its own Task completed or was not chosen.
  const needsYou: AutomationNeed[] = [...holds].map(([taskId, hold]) => ({ taskId, ...hold }));
  const held = new Set([...holds.keys(), ...answered.keys(), ...(input.passedOver ?? [])]);
  for (const [taskId, hold] of requests.tasks) {
    if (
      !holds.has(taskId) &&
      chosen.some((entry) => reachable(entry, dependencies).includes(taskId))
    ) {
      needsYou.push({ taskId, ...hold });
    }

    held.add(taskId);
  }

  const free = chosen.filter(
    (taskId) =>
      !held.has(taskId) && !reachable(taskId, dependencies).some((entry) => held.has(entry)),
  );
  const starts = [
    ...specificationStart(input),
    ...free.flatMap((taskId) => taskStart(input, tasks.get(taskId)!)),
  ];
  const missing = missingTasks(chosen, new Set(scope.tasks), tasks, broken);
  const decisions = decisionWork(reading);
  // Another request that waits for the owner does not keep a decision from being carried out.
  const carryOut =
    wholeHold(input, decisions.session) === undefined && !reading.notes?.unreadable.length
      ? decisions.next
      : undefined;
  const whole =
    carryOut === undefined ? wholeHold(input, decisions.session ?? requests.whole) : undefined;
  const next =
    whole === undefined && carryOut === undefined
      ? (starts.find((start) => start.kind === 'continue') ?? starts[0])
      : undefined;

  return {
    ...(next ? { next } : {}),
    ...(carryOut ? { carryOut } : {}),
    standing: standingOf(),
    needsYou,
    queued: starts.flatMap(({ subject }) => (subject.kind === 'task' ? [subject.taskId] : [])),
    missing,
  };

  function standingOf(): AutomationStanding {
    if (carryOut !== undefined) {
      return { kind: 'running' };
    }

    // An agent that carries a decision out is still automation's own.
    if (
      chosen.length === 0 &&
      !atChosenStep(reading, scope) &&
      (decisions.session === undefined || whole !== decisions.session)
    ) {
      return { kind: 'finished' };
    }

    if (whole !== undefined) {
      return whole;
    }

    if (next !== undefined) {
      return { kind: 'running' };
    }

    if (needsYou.length > 0) {
      return { kind: 'waiting', cause: 'tasks-need-you' };
    }

    const [saved] = answered.values();
    if (saved !== undefined) {
      return { kind: 'waiting', cause: 'answer-saved', source: saved };
    }

    return missing.length > 0
      ? { kind: 'cannot-go-on' }
      : { kind: 'waiting', cause: 'context-awaited' };
  }
}

/** The result (`step#attempt`) whose answer the owner saved, while it is not applied. */
function savedAnswerOf(
  { answers }: Pick<AutomationReading, 'answers'>,
  run: WorkflowRun,
): string | undefined {
  const record = awaitedAttemptOf(run);

  return record && answerOf(answers, record)?.state === 'saved'
    ? `${record.step}#${record.attempt}`
    : undefined;
}

/** Every Task a Task depends on, directly or not. */
function reachable(taskId: string, dependencies: (taskId: string) => readonly string[]): string[] {
  const found = new Set<string>();
  const waiting = [...dependencies(taskId)];
  for (let id = waiting.pop(); id !== undefined; id = waiting.pop()) {
    if (!found.has(id)) {
      found.add(id);
      waiting.push(...dependencies(id));
    }
  }

  return [...found];
}

/** What holds every start in the Specification; `running` while an agent works. */
function wholeHold(
  { reading, turns }: AutomationInput,
  requests: AutomationStanding | undefined,
): AutomationStanding | undefined {
  const open = openAgentAttemptsOf(reading);
  const turnOf = (attempt: OpenAgentAttempt): AutomationTurn =>
    turns.get(attempt.attemptId ?? '') ?? 'unknown';
  const sourceOf = (attempt: OpenAgentAttempt) =>
    attempt.attemptId ?? `${subjectKey(attempt.subject)}:${attempt.step}#${attempt.attempt}`;
  if (open.some((attempt) => turnOf(attempt) === 'working')) {
    return { kind: 'running' };
  }

  const { attemptCommit } = reading;
  if (attemptCommit) {
    return attemptCommit.reason === 'attempt-commit-failed'
      ? { kind: 'stopped', cause: 'attempt-commit-failed', source: attemptCommit.attemptId }
      : { kind: 'waiting', cause: 'attempt-commit-pending', source: attemptCommit.attemptId };
  }

  const [suspension] = reading.heldSuspensions;
  if (suspension) {
    return { kind: 'waiting', cause: 'held-suspension', source: suspension.attemptId };
  }

  const asking = open.find((attempt) => turnOf(attempt) === 'asks');
  if (asking) {
    return { kind: 'waiting', cause: 'agent-asks', source: sourceOf(asking) };
  }

  // The Engine would start another Task here when the checkout is clean. The work of this attempt is
  // not done, and the commit of another agent would change what it goes on from.
  const [ended] = open;
  if (ended) {
    return {
      kind: 'stopped',
      cause: turnOf(ended) === 'ended' ? 'agent-ended' : 'agent-outcome-unknown',
      source: sourceOf(ended),
    };
  }

  if (requests) {
    return requests;
  }

  const run = reading.inspection.specification?.record.run;
  const position = run?.position;

  return position?.state === 'awaiting-confirmation'
    ? {
        kind: 'waiting',
        cause: savedAnswerOf(reading, run!) ? 'answer-saved' : 'awaiting-confirmation',
        source: `${position.step}#${position.attempt}`,
      }
    : undefined;
}

/** The decisions agents carry out in a Session of their own: the next one, or the Session at work. */
function decisionWork({ notes }: AutomationReading): {
  readonly next?: AutomationCarryOut;
  readonly session?: AutomationStanding;
} {
  let next: AutomationCarryOut | undefined;
  for (const { note, state } of notes?.entries ?? []) {
    const { current, carrier } = state.decision ?? {};
    if (current === undefined || carrier === undefined) {
      continue;
    }

    if (carrier.kind === 'session') {
      return {
        session:
          carrier.state === 'asks'
            ? { kind: 'waiting', cause: 'agent-asks', source: note.id }
            : { kind: 'running' },
      };
    }

    if (carrier.kind === 'automation') {
      next ??= { noteId: note.id, decisionId: current.eventId };
    }
  }

  return next ? { next } : {};
}

/** What the open decision requests hold; notes that do not read back may hold a request. */
function requestHolds(
  { notes }: AutomationReading,
  isTask: (taskId: string) => boolean,
): {
  readonly whole?: AutomationStanding;
  readonly tasks: ReadonlyMap<string, Hold>;
} {
  const tasks = new Map<string, Hold>();
  const [unreadable] = notes?.unreadable ?? [];
  let whole: AutomationStanding | undefined = unreadable
    ? { kind: 'stopped', cause: 'notes-unreadable' }
    : undefined;
  for (const entry of notes?.entries ?? []) {
    const scope = requestScopeOf(entry, isTask);
    const source = entry.note.id;
    const cause = isNotCarriedOut(entry) ? 'decision-not-carried-out' : 'decision-request';
    if (scope?.kind === 'everything') {
      whole ??= { kind: 'waiting', cause, source };
    } else if (scope && !tasks.has(scope.taskId)) {
      tasks.set(scope.taskId, { cause, source });
    }
  }

  return { ...(whole ? { whole } : {}), tasks };
}

/** Why a chosen Task is left to a person; `undefined` when nothing of its own holds it. */
function taskHold(input: AutomationInput, task: ExecutionTask): Hold | undefined {
  const { reading } = input;
  const { taskId, run } = task;
  if (task.status === 'draft' || task.status === 'on-hold') {
    return { cause: task.status === 'draft' ? 'task-draft' : 'task-on-hold' };
  }

  const position = taskPosition(task);
  if (position.state === 'active' || position.state === 'awaiting-confirmation') {
    const record = run?.attempts.find(
      (entry) => entry.step === position.step && entry.attempt === position.attempt,
    );

    return position.state === 'awaiting-confirmation'
      ? { cause: 'awaiting-confirmation', source: `${position.step}#${position.attempt}` }
      : record?.actor?.class === 'agent'
        ? undefined
        : { cause: 'person-working', source: `${position.step}#${position.attempt}` };
  }

  const definition = run && pinnedDefinitionIfUnchanged(reading.catalogue, run);
  if (run && !definition) {
    return { cause: 'definition' };
  }

  const subject: WorkflowSubject = { kind: 'task', specId: task.specId, taskId };

  return (
    (run && definition
      ? runHold(input, subject, run, definition)
      : unstartedHold(reading, taskId)) ??
    blockerHold(reading.facts.get(taskId)?.startBlockers ?? []) ??
    leftToOwner(input, taskId)
  );
}

function leftToOwner(input: AutomationInput, taskId: string): Hold | undefined {
  const cause = input.leftToOwner?.get(taskId);

  return cause === undefined ? undefined : { cause };
}

/** What the history of a started run leaves to the owner. */
function runHold(
  input: AutomationInput,
  subject: WorkflowSubject,
  run: WorkflowRun,
  definition: WorkflowDefinition,
): Hold | undefined {
  const { findingDecisions } = input.reading;
  const source = `${subjectKey(subject)}@${newestSequence(run)}`;
  const decisions = findingDecisionsOf({ findingDecisions }, subject);
  const returned = lastReturn(definition, run);
  // Only right after a return: one more round started by hand goes on to its review.
  if (
    returned !== undefined &&
    returned === run.attempts.findLast(isResultInEffect) &&
    runFindingSignals(definition, run, decisions).length > 0
  ) {
    return { cause: 'findings-repeat', source };
  }

  const decision = continuationOf(run, definition, input.reading.catalogue);
  const step = automaticStep(decision);
  if (step === undefined) {
    return decision.kind === 'attention'
      ? { cause: CONTINUATION_CAUSES[decision.reason], source }
      : { cause: 'owner-action' };
  }

  // Rounds that no result sends back are counted by nothing else, so the starts themselves are: since
  // the last return, whose rounds have their own limit, and the last action of someone else.
  const own = input.started.filter((entry) => subjectKey(entry.subject) === subjectKey(subject));
  const bySequence = new Set(own.map((entry) => entry.sequence));
  const counted = Math.max(
    returned?.sequence ?? 0,
    ...run.returns.map((entry) => entry.sequence),
    ...run.attempts
      .filter((entry) => !bySequence.has(entry.sequence) || entry.confirmation !== undefined)
      .map((entry) => entry.sequence),
  );

  return own.filter((entry) => entry.step === step && entry.sequence > counted).length >=
    returnsToOwner(definition)
    ? { cause: 'started-repeatedly', source }
    : undefined;
}

/** The first step of a Task only a person may do. */
function unstartedHold(reading: AutomationReading, taskId: string): Hold | undefined {
  const position = reading.actions.get(taskId)?.position;
  const agent = position?.kind === 'not-started' ? position.next.agent : undefined;

  return agent?.kind !== 'unavailable'
    ? undefined
    : { cause: agent.reason === 'not-an-executor' ? 'human-step' : 'agent-not-chosen' };
}

const CONTINUATION_CAUSES: Record<
  Extract<ContinuationDecision, { kind: 'attention' }>['reason'],
  AutomationCause
> = {
  'owner-action': 'owner-action',
  'human-step': 'human-step',
  'archetype-missing': 'agent-not-chosen',
  'provider-not-chosen': 'agent-not-chosen',
  'model-missing': 'agent-not-chosen',
  'session-unavailable': 'session-unavailable',
  'tasks-stuck': 'owner-action',
  'task-escalated': 'owner-action',
};

/**
 * The step an automatic transition leads to. An agent role without a chosen provider or model still
 * counts: the recommendation made at the start decides whether there is an agent for it.
 */
const automaticStep = (decision: ContinuationDecision): string | undefined =>
  decision.kind === 'continue' ||
  (decision.kind === 'attention' &&
    (decision.reason === 'provider-not-chosen' || decision.reason === 'model-missing'))
    ? decision.step
    : undefined;

const BLOCKER_CAUSES: Partial<Record<StartBlocker['kind'], AutomationCause>> = {
  broken: 'task-broken',
  'definition-changed': 'definition',
  'type-not-allowed': 'definition',
  'definition-missing': 'definition',
  'not-configured': 'definition',
  'context-unresolved': 'context-unresolved',
  'gates-unsatisfied': 'gates-unsatisfied',
};

/** Waiting for a Task that can complete, or for a document it writes, passes by itself. */
function blockerHold(blockers: readonly StartBlocker[]): Hold | undefined {
  for (const blocker of blockers) {
    if (blocker.kind === 'dependencies' && blocker.unsatisfiable.length > 0) {
      return { cause: 'dependency-unsatisfiable', source: blocker.unsatisfiable[0]! };
    }

    const cause = BLOCKER_CAUSES[blocker.kind];
    if (cause !== undefined) {
      return { cause };
    }
  }

  return undefined;
}

/** The start of a Task nothing holds, when it can start now. */
function taskStart({ reading }: AutomationInput, task: ExecutionTask): AutomationStart[] {
  const { taskId, run } = task;
  const position = reading.actions.get(taskId)?.position;
  const startable = position?.kind === 'not-started' || position?.kind === 'ready';

  return startable
    ? [
        {
          subject: { kind: 'task', specId: task.specId, taskId },
          step: position.next.step.id,
          kind: position.kind === 'ready' ? 'continue' : 'first',
          after: newestSequence(run),
        },
      ]
    : [];
}

/** The next step of the Specification itself, when it is chosen and follows automatically. */
function specificationStart(input: AutomationInput): AutomationStart[] {
  const { reading, scope } = input;
  const { specId, specification } = reading.inspection;
  const run = specification?.record.run;
  if (run?.position.state !== 'ready' || !atChosenStep(reading, scope)) {
    return [];
  }

  const definition = pinnedDefinitionIfUnchanged(reading.catalogue, run);

  const subject: WorkflowSubject = { kind: 'specification', specId };

  return !definition || runHold(input, subject, run, definition)
    ? []
    : [{ subject, step: run.position.step, kind: 'continue', after: newestSequence(run) }];
}

/** The Specification stands at a step automation may start. */
function atChosenStep(reading: AutomationReading, scope: AutomationScope): boolean {
  const position = reading.inspection.specification?.record.run.position;

  return (
    position !== undefined && 'step' in position && scope.specificationSteps.includes(position.step)
  );
}

/** The open Tasks outside the choice that the open chosen ones need, in the order of the reading. */
function missingTasks(
  open: readonly string[],
  chosen: ReadonlySet<string>,
  tasks: ReadonlyMap<string, ExecutionTask>,
  broken: ReadonlySet<string>,
): string[] {
  const needed = new Set(
    open.flatMap((taskId) => reachable(taskId, (id) => tasks.get(id)?.dependsOn ?? [])),
  );

  return [...tasks.keys(), ...broken].filter((taskId) => {
    const task = tasks.get(taskId);

    return needed.has(taskId) && !chosen.has(taskId) && (task === undefined || !isTaskClosed(task));
  });
}
