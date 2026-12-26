import { createHash } from 'node:crypto';

import {
  AGENT_NOTE_TASK_RESOLUTIONS,
  isDecisionEventChange,
  isPlanningEventChange,
  type AgentNote,
  type AgentNoteEvent,
  type AgentNotePlanTaskProgress,
  type AgentNoteStatus,
  isAttemptNoteSource,
} from '@nevo/specflow-contracts/documents';
import type {
  AgentNoteDecisionState,
  AgentNoteEntry,
  AgentNoteState,
} from '@nevo/specflow-contracts/documents';

import type { TaskStatus } from '../../tasks/resource/model';
import { WorkflowError } from '../errors';
import { agentAttemptBindingOf, isTaskEscalated, taskPosition, type ExecutionTask } from './model';
import type { ExecutionSnapshot } from './store';

/**
 * The read model of a note's lifecycle (ADR 0032): a pure fold of its create-only events into its
 * state. Nothing here reads or writes a file.
 *
 * - Events form a history by `previous` (the head the change saw) and `supersedes` (the other heads
 *   of a forked history the change joined). The heads are the events no other event names.
 * - Each event's recorded state follows from its parents: `resolve` → `done`, `reject` →
 *   `rejected`, `reopen` → `open`, `retarget` → the new target, the status unchanged; `escalate` →
 *   `open` when a Task had the note, else the status unchanged. A note with no
 *   event is `open` about its own `target` (notes stored before the lifecycle read unchanged).
 *   `plan` → `open`, given to its Tasks; `postpone` → `open` (later) or `outside`; both
 *   replace the outcome, target and earlier plan, and every later change but a Task's own part
 *   (below) ends them. A `resolve` by an agent of one planned Task, while another has not handled
 *   its part, only marks that part handled. A `retarget` takes a note out of the Task it was
 *   resolved into.
 * - A `reopen` by an agent of a Task whose agent stated the outcome takes that statement back: the
 *   note is the Task's work again (its part of the plan, or about the Task), not the owner's.
 * - A fork (two heads, from changes made in two checkouts and merged) is never decided by time. The
 *   heads agree only when their status, resolution and its Task are all equal: then that outcome
 *   holds (one of the agreeing events decides it, so a derived reopen still works); otherwise the
 *   note is `open` with no deciding event. The same holds when a change joins the heads, so a
 *   retarget never restores `done`/`rejected` from a conflict. Heads under the same `plan` event
 *   agree: each Task handled its part, and the parts add up. The target is the heads' common one,
 *   else the whole Specification; `diverged` names the heads while they are not joined.
 * - Effective status: a note resolved `task-created`/`task-updated` is given to that Task, and only a
 *   later change closes it. While the Task still works it is `open` and planned (`plan`), about that
 *   Task; when the Task is not registered, is cancelled or ended it is `open` again (`reopened`),
 *   whatever event version stored the resolution. Derived at read and never written.
 * - `plan` (derived): the live Tasks an open note is given to: by a Task resolution, by a `plan`
 *   event, or the Task it is about. One planned Task that will not handle its part ends the plan:
 *   the whole note falls back, naming that Task. `inWork` (derived): an agent attempt of the Task
 *   started after the note was given to it.
 * - `declined`: an agent of a Task moved the note out of it, or reopened the resolution that gave it
 *   to its Task, with the reason; any later change ends it.
 * - `postponed.due` (derived): every Task of the Specification ended, and there is one.
 * - Effective target: an effectively open note (a derived reopen included) whose target Task is not
 *   registered, is cancelled or whose run ended is about the whole Specification (`fallback`, the
 *   recorded target kept there), derived at read and never written, so it reaches Specification
 *   steps and `notes` gates instead of nobody.
 */

/**
 * The registered Tasks of the Specification with their status and current title; a Task not in it
 * is not registered.
 */
export type AgentNoteTasks = ReadonlyMap<
  string,
  {
    readonly status: TaskStatus;
    readonly title: string;
    /** The Task's run ended (`terminal`): it takes no more work. */
    readonly finished: boolean;
    /** Its run started. */
    readonly started?: true;
    /** When its last agent attempt started. */
    readonly agentStartedAt?: string;
    /** The agent attempt that escalated, while the Task is on hold by it ({@link escalatedByOf}). */
    readonly escalatedBy?: EscalatingAttempt;
  }
>;

/** The agent attempt of a Task whose finish escalated it to the Specification. */
export interface EscalatingAttempt {
  readonly step: string;
  readonly attempt: number;
  readonly attemptId: string;
}

/**
 * The agent attempt a Task is on hold by: its last one, because nothing starts on a Task on hold.
 * `undefined` when the Task is not escalated or a person's own finish escalated it.
 */
function escalatedByOf(
  task: Parameters<typeof isTaskEscalated>[0],
  run: ExecutionTask['run'],
): EscalatingAttempt | undefined {
  const last = isTaskEscalated(task) ? run?.attempts.at(-1) : undefined;
  const attemptId = agentAttemptBindingOf(last)?.attemptId;

  return last !== undefined && attemptId !== undefined
    ? { step: last.step, attempt: last.attempt, attemptId }
    : undefined;
}

/** The owner's `plan` in force: its Tasks, and which of them handled their part. */
interface RecordedPlan {
  readonly eventId: string;
  readonly taskIds: readonly string[];
  readonly titles: readonly string[];
  readonly handled: readonly { readonly taskId: string; readonly eventId: string }[];
  /** The statements an agent of their Task took back: a merge does not bring them back. */
  readonly takenBack: readonly string[];
}

interface RecordedState {
  readonly status: AgentNoteStatus;
  readonly target: { readonly taskId?: string };
  /** The event that set the status (for states that agree, one of their events). */
  readonly statusEventId?: string;
  /**
   * The owner's decision in force on a decision request (its `decide` event id): set by `decide`,
   * kept by `resolve`, `reopen` and `retarget`, cleared by `reject` (#328 S2), by an `escalate` that
   * gives the request back and by a Task that does so or takes back its answer: the owner decides
   * again.
   */
  readonly decision?: string;
  /**
   * What the outcome is, for comparing heads: the status, for a resolution its kind and Task, and
   * the decision in force. Two states agree only when this is equal.
   */
  readonly outcome: string;
  /** The decisions the heads of a fork held when they disagreed (the conflict an owner settles). */
  readonly conflict?: readonly string[];
  /** The heads of a fork disagreed on the outcome, and no change settled it yet. */
  readonly disputed?: true;
  readonly plan?: RecordedPlan;
  /** The Task a `task-created`/`task-updated` resolution in force gave the note to. */
  readonly givenTo?: string;
  /**
   * The outcome is what an agent of a Task the note was given to said: the plan it closed the last
   * part of, or the Task a resolution gave it to. {@link withdrawn} takes it back.
   */
  readonly stated?: { readonly plan: RecordedPlan } | { readonly taskId: string };
  /** The change with which an agent of a Task said it did not do the note, until any later one. */
  readonly declined?: {
    readonly taskId: string;
    readonly reason: string;
    readonly eventId: string;
  };
  readonly postponed?: Pick<
    NonNullable<AgentNoteState['postponed']>,
    'until' | 'eventId' | 'reason'
  >;
}

const planOutcome = (plan: RecordedPlan): string =>
  `open|plan:${plan.taskIds.join(',')}|handled:${plan.handled.map((part) => part.taskId).join(',')}`;

/** The plan with more parts handled. */
function withHandled(plan: RecordedPlan, parts: RecordedPlan['handled']): RecordedPlan {
  const all = [...plan.handled, ...parts].filter((part) => !plan.takenBack.includes(part.eventId));

  return {
    ...plan,
    handled: plan.taskIds.flatMap((id) => all.find((part) => part.taskId === id) ?? []),
  };
}

const allHandled = (plan: RecordedPlan): boolean => plan.handled.length === plan.taskIds.length;

/**
 * What a reopening by an agent of `taskId` leaves when an agent of that Task stated the outcome (or
 * its part): the note is the Task's work again. `undefined` when none did, so also for an outcome
 * the owner or anyone else decided. One exception: a decision request is always about the whole
 * Specification (`foldAgentNote` gives it no target), so one that is taken back goes to the owner,
 * not to the Task, and no earlier decision stays in force for another agent to carry out.
 */
function withdrawn(state: RecordedState, taskId: string): RecordedState | undefined {
  const { stated } = state;
  const plan = state.plan ?? (stated !== undefined && 'plan' in stated ? stated.plan : undefined);
  if (plan?.handled.some((part) => part.taskId === taskId)) {
    const own = plan.handled.filter((part) => part.taskId === taskId);
    const left = {
      ...plan,
      handled: plan.handled.filter((part) => part.taskId !== taskId),
      takenBack: [...plan.takenBack, ...own.map((part) => part.eventId)],
    };

    return { status: 'open', outcome: planOutcome(left), target: {}, plan: left };
  }

  return stated !== undefined && 'taskId' in stated && stated.taskId === taskId
    ? { ...OPEN, target: { taskId } }
    : undefined;
}

/** The outcome with the decision in force: an ordinary note's outcome is unchanged. */
const withDecision = (outcome: string, decision: string | undefined): string =>
  decision === undefined ? outcome : `${outcome}|decision:${decision}`;

const OPEN: Pick<RecordedState, 'status' | 'outcome'> = { status: 'open', outcome: 'open' };

/** Oldest first, then by id: the order a note's history is shown in. */
export function byEventTime(left: AgentNoteEvent, right: AgentNoteEvent): number {
  return left.at === right.at ? left.id.localeCompare(right.id) : left.at < right.at ? -1 : 1;
}

/** The events of each note, by note id. */
export function eventsByNote(
  events: readonly AgentNoteEvent[],
): ReadonlyMap<string, readonly AgentNoteEvent[]> {
  const grouped = new Map<string, AgentNoteEvent[]>();
  for (const event of events) {
    const list = grouped.get(event.noteId) ?? [];
    list.push(event);
    grouped.set(event.noteId, list);
  }

  return grouped;
}

/** The changes a change follows: the head it saw and the other heads it joined. */
export const parentsOf = (event: AgentNoteEvent): string[] => [
  ...(event.previous !== null ? [event.previous] : []),
  ...(event.supersedes ?? []),
];

/**
 * Whether changes of one note follow each other in a circle, or one follows itself: no first change, so
 * the history says nothing. A parent that is not among the events is ignored here (`noteFilesOf`
 * reports it).
 */
export function followsItself(events: readonly AgentNoteEvent[]): boolean {
  const ids = new Set(events.map((event) => event.id));
  const waitsFor = new Map<string, number>();
  const children = new Map<string, string[]>();
  for (const event of events) {
    const parents = parentsOf(event).filter((id) => ids.has(id));
    waitsFor.set(event.id, parents.length);
    for (const parent of parents) {
      children.set(parent, [...(children.get(parent) ?? []), event.id]);
    }
  }

  // Follow the history from its first changes: a circle is never reached.
  const reached = [...ids].filter((id) => waitsFor.get(id) === 0);
  for (const id of reached) {
    for (const child of children.get(id) ?? []) {
      const left = waitsFor.get(child)! - 1;
      waitsFor.set(child, left);
      if (left === 0) {
        reached.push(child);
      }
    }
  }

  return reached.length < ids.size;
}

/**
 * The heads of a note's history, oldest first (the last one is the note's revision): the events no
 * other event of the note names as its `previous` or in `supersedes`. Notes read from files hold every
 * parent they name: `noteFilesOf` leaves the others out.
 */
export function noteHeads(events: readonly AgentNoteEvent[]): readonly AgentNoteEvent[] {
  const named = new Set(events.flatMap(parentsOf));

  return events.filter((event) => !named.has(event.id)).sort(byEventTime);
}

function combined(states: readonly RecordedState[], base: RecordedState): RecordedState {
  const [first, ...rest] = states;
  if (first === undefined) {
    return base;
  }

  const plan = first.plan;
  if (plan !== undefined && rest.every((state) => state.plan?.eventId === plan.eventId)) {
    // Tasks of one plan handled their parts in two checkouts: the parts add up.
    const parts = states.flatMap((state) => state.plan?.handled ?? []);

    const takenBack = states.flatMap((state) => state.plan?.takenBack ?? []);
    const sum = withHandled({ ...plan, takenBack }, parts);

    return allHandled(sum)
      ? {
          status: 'done',
          outcome: `done:${plan.eventId}`,
          target: first.target,
          statusEventId: parts.map((part) => part.eventId).sort()[0]!,
          stated: { plan: sum },
        }
      : { ...first, plan: sum, outcome: planOutcome(sum) };
  }

  const agree = rest.every((state) => state.outcome === first.outcome);
  const sameTarget = rest.every((state) => state.target.taskId === first.target.taskId);
  const target = sameTarget ? first.target : {};
  if (!agree) {
    // An unresolved conflict of outcomes: open, decided by no event, and with no decision in force
    // (a decision request waits for the owner again, never decided by time).
    const decisions = [
      ...new Set(states.flatMap((state) => (state.decision !== undefined ? [state.decision] : []))),
    ].sort();

    return {
      ...OPEN,
      target,
      disputed: true,
      ...(decisions.length > 1 ? { conflict: decisions } : {}),
    };
  }

  // Agreeing states decide alike; the lowest event id stands for them, whatever their order.
  const [statusEventId] = states
    .flatMap((state) => (state.statusEventId !== undefined ? [state.statusEventId] : []))
    .sort();

  return {
    status: first.status,
    outcome: first.outcome,
    target,
    ...(statusEventId !== undefined ? { statusEventId } : {}),
    ...(first.decision !== undefined ? { decision: first.decision } : {}),
    ...(first.plan !== undefined ? { plan: first.plan } : {}),
    ...(first.givenTo !== undefined ? { givenTo: first.givenTo } : {}),
    // A Task takes back only what its agents said: an outcome the owner also decided stays theirs.
    ...(first.stated !== undefined && rest.every((state) => state.stated !== undefined)
      ? { stated: first.stated }
      : {}),
    ...(first.declined !== undefined &&
    rest.every((state) => state.declined?.eventId === first.declined?.eventId)
      ? { declined: first.declined }
      : {}),
    ...(first.postponed !== undefined ? { postponed: first.postponed } : {}),
  };
}

/** The Task of the agent attempt that made a change, if one did. */
const authorTaskId = (event: AgentNoteEvent): string | undefined =>
  event.author.kind === 'attempt' ? event.author.taskId : undefined;

/** What an agent of a Task said when it put the note back to the owner, if this change is that. */
function declinedBy(event: AgentNoteEvent): Pick<RecordedState, 'declined'> {
  const { change } = event;
  const taskId = authorTaskId(event);
  const reason =
    change.kind === 'reopen' || (change.kind === 'retarget' && change.targetTaskId === null)
      ? change.reason
      : undefined;

  return taskId !== undefined && reason !== undefined
    ? { declined: { taskId, reason, eventId: event.id } }
    : {};
}

/** The plan with the part of the change's author handled; `undefined` when it has none. */
function handledBy(
  event: AgentNoteEvent,
  plan: RecordedPlan | undefined,
): RecordedPlan | undefined {
  const taskId = authorTaskId(event);

  return plan !== undefined && taskId !== undefined && plan.taskIds.includes(taskId)
    ? withHandled(plan, [{ taskId, eventId: event.id }])
    : undefined;
}

/** Whether a change that closes a note is a statement of an agent of the Task it was given to. */
function statedBy(event: AgentNoteEvent, prior: RecordedState): Pick<RecordedState, 'stated'> {
  const plan = handledBy(event, prior.plan);
  const taskId = authorTaskId(event);
  if (plan !== undefined) {
    return { stated: { plan } };
  }

  return taskId !== undefined && prior.givenTo === taskId ? { stated: { taskId } } : {};
}

function applied(event: AgentNoteEvent, prior: RecordedState): RecordedState {
  const change = event.change;
  const {
    conflict: _settled,
    disputed: _joined,
    declined: _before,
    stated: _said,
    plan,
    postponed,
    ...rest
  } = prior;
  // Every change but a Task's own part ends a plan and a postponement, the event that set it too.
  const base: RecordedState =
    plan === undefined && postponed === undefined
      ? rest
      : { ...OPEN, outcome: withDecision(OPEN.outcome, prior.decision), target: prior.target };
  const decision = prior.decision !== undefined ? { decision: prior.decision } : {};
  switch (change.kind) {
    case 'resolve': {
      const handled = handledBy(event, plan);
      if (handled !== undefined && !allHandled(handled)) {
        return { ...prior, plan: handled, outcome: planOutcome(handled) };
      }

      return {
        status: 'done',
        outcome: withDecision(`done:${change.resolution}:${change.taskId ?? ''}`, prior.decision),
        target: prior.target,
        statusEventId: event.id,
        ...(change.taskId !== undefined ? { givenTo: change.taskId } : statedBy(event, prior)),
        ...decision,
      };
    }

    case 'reject':
      // The owner declined: no decision stays in force.
      return {
        status: 'rejected',
        outcome: 'rejected',
        target: prior.target,
        statusEventId: event.id,
        ...statedBy(event, prior),
      };
    case 'reopen': {
      const author = authorTaskId(event);
      const again = author !== undefined ? withdrawn(prior, author) : undefined;
      if (again !== undefined) {
        return { ...again, statusEventId: event.id };
      }

      // Its own Task gives the note back: it is not about that Task any more, and a decision it was to
      // carry out is the owner's to take again, never another agent's to carry out instead.
      if (prior.givenTo !== undefined && prior.givenTo === author) {
        return { ...OPEN, target: {}, statusEventId: event.id, ...declinedBy(event) };
      }

      return {
        ...OPEN,
        outcome: withDecision(OPEN.outcome, prior.decision),
        target: prior.target,
        statusEventId: event.id,
        ...declinedBy(event),
        ...decision,
      };
    }

    case 'retarget':
      // Keeps the status and the event that decided it: never restores or loses an outcome. A Task
      // resolution is no outcome: the note leaves that Task.
      return {
        ...(prior.givenTo !== undefined
          ? {
              ...OPEN,
              outcome: withDecision(OPEN.outcome, prior.decision),
              statusEventId: event.id,
              ...decision,
            }
          : base),
        target: change.targetTaskId === null ? {} : { taskId: change.targetTaskId },
        ...declinedBy(event),
      };
    case 'escalate':
      // A decision request is about the whole Specification. A Task the note was given to loses it:
      // the question is the owner's, so no agent of that Task closes it. An earlier decision is no
      // longer in force: an agent gave the request back, so none carries that decision out.
      return prior.givenTo !== undefined || prior.decision !== undefined
        ? { ...OPEN, target: {}, statusEventId: event.id }
        : { ...base, target: {} };
    case 'decide':
      // Direct decision promotes a Task-scoped note to whole-Specification scope and clears any
      // prior closed status (e.g. a derived reopen after a created Task was cancelled).
      return {
        ...base,
        status: 'open',
        statusEventId: event.id,
        target: {},
        outcome: withDecision('open', event.id),
        decision: event.id,
      };
    case 'plan': {
      const planned = {
        eventId: event.id,
        taskIds: change.taskIds,
        titles: change.taskTitles,
        handled: [],
        takenBack: [],
      };

      return {
        status: 'open',
        outcome: planOutcome(planned),
        target: {},
        statusEventId: event.id,
        plan: planned,
      };
    }

    case 'postpone':
      return {
        status: change.until === 'outside' ? 'outside' : 'open',
        outcome: change.until === 'outside' ? 'outside' : 'open|postponed',
        target: {},
        statusEventId: event.id,
        postponed: {
          until: change.until,
          eventId: event.id,
          ...(change.reason !== undefined ? { reason: change.reason } : {}),
        },
      };
  }
}

/** Never for notes read from files: `noteFilesOf` leaves such a note out ({@link followsItself}). */
function corrupt(note: AgentNote): never {
  throw new WorkflowError(
    'WORKFLOW_STATE_CORRUPT',
    `The history of the agent note "${note.id}" is not valid (a change names itself as its own predecessor).`,
  );
}

/** The recorded state after each event, computed once per event; a cycle fails closed. */
function recordedStates(
  note: AgentNote,
  events: readonly AgentNoteEvent[],
): (event: AgentNoteEvent) => RecordedState {
  const byId = new Map(events.map((event) => [event.id, event]));
  const base: RecordedState = { ...OPEN, target: note.target };
  const done = new Map<string, RecordedState>();
  const visiting = new Set<string>();

  // An explicit stack, not recursion: a note takes any number of changes, one after another.
  return (head) => {
    const stack = [head];
    while (stack.length > 0) {
      const event = stack.at(-1)!;
      if (done.has(event.id)) {
        stack.pop();
        continue;
      }

      const parents = parentsOf(event).flatMap((id) => byId.get(id) ?? []);
      const waiting = parents.filter((parent) => !done.has(parent.id));
      if (waiting.length > 0) {
        if (waiting.some((parent) => parent.id === event.id || visiting.has(parent.id))) {
          corrupt(note);
        }

        visiting.add(event.id);
        stack.push(...waiting);
        continue;
      }

      const states = parents.map((parent) => done.get(parent.id)!);
      done.set(event.id, applied(event, combined(states, base)));
      visiting.delete(event.id);
      stack.pop();
    }

    return done.get(head.id)!;
  };
}

/**
 * The id of the `escalate` event a note added as a decision request is recorded with (`notes add
 * --decision`, or the owner's own request): derived from the note id, so the note and its escalation
 * are known to belong together without comparing times.
 */
export function escalationEventId(noteId: string): string {
  const hex = createHash('sha256').update(`${noteId}:escalate`).digest('hex');

  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

/**
 * Whether a note's history makes it a decision request (#328 S2): any event in the decision
 * vocabulary (`isDecisionEventChange`).
 */
export function isDecisionRequest(events: readonly AgentNoteEvent[]): boolean {
  return events.some((event) => isDecisionEventChange(event.change));
}

/**
 * The decision-request part of a note's state: the latest `escalate`, the decision in force, a
 * conflict of decisions, the escalation recorded with the note (`raisedWith`) and the Task on hold by
 * the attempt that raised it (`heldTasks`); `phase` while it `waits` (open, and no Task carries it out).
 */
function decisionStateOf(
  note: AgentNote,
  own: readonly AgentNoteEvent[],
  recorded: RecordedState,
  waits: boolean,
  tasks: AgentNoteTasks | undefined,
): AgentNoteDecisionState {
  const noteId = note.id;
  const raisedWith = escalationEventId(noteId);
  const heldTasks = heldTasksOf(note, tasks);
  const escalation = own.filter((event) => event.change.kind === 'escalate').at(-1);
  const decided = own.find((event) => event.id === recorded.decision);
  const current =
    decided?.change.kind === 'decide'
      ? {
          eventId: decided.id,
          at: decided.at,
          instruction: decided.change.instruction,
          route:
            decided.change.route.kind === 'return'
              ? {
                  kind: 'return' as const,
                  step: decided.change.route.step,
                  ...(decided.change.stepTitle !== undefined
                    ? { title: decided.change.stepTitle }
                    : {}),
                }
              : { kind: 'in-place' as const },
          ...(decided.change.answer !== undefined ? { answer: decided.change.answer } : {}),
        }
      : undefined;

  return {
    ...(waits ? { phase: current !== undefined ? 'awaiting-execution' : 'awaiting-owner' } : {}),
    ...(escalation?.change.kind === 'escalate'
      ? {
          escalation: {
            eventId: escalation.id,
            at: escalation.at,
            reason: escalation.change.reason,
            ...(escalation.author.kind !== 'owner' &&
            own.slice(0, own.indexOf(escalation)).some(({ change }) => change.kind === 'decide')
              ? { givenBack: true as const }
              : {}),
            ...(escalation.change.recommendation !== undefined
              ? { recommendation: escalation.change.recommendation }
              : {}),
            ...(escalation.change.recommendedReturn !== undefined
              ? {
                  recommendedReturn: {
                    step: escalation.change.recommendedReturn,
                    ...(escalation.change.stepTitle !== undefined
                      ? { title: escalation.change.stepTitle }
                      : {}),
                  },
                }
              : {}),
          },
        }
      : {}),
    ...(current !== undefined ? { current } : {}),
    ...(recorded.conflict !== undefined ? { conflict: { decisions: [...recorded.conflict] } } : {}),
    ...(own.some((event) => event.id === raisedWith && event.change.kind === 'escalate')
      ? { raisedWith }
      : {}),
    ...(heldTasks.length > 0 ? { heldTasks } : {}),
  };
}

/** The Task whose agent attempt wrote the note, if one did. */
const sourceTaskId = (note: AgentNote): string | undefined =>
  isAttemptNoteSource(note.source) ? note.source.taskId : undefined;

/**
 * The Task on hold that waits for this request: the attempt that wrote the note is the attempt that
 * escalated the Task (step, number and id), never a comparison of times. A request the owner, a
 * Session or another attempt wrote belongs to no escalation, whatever Task it is about.
 */
function heldTasksOf(
  note: AgentNote,
  tasks: AgentNoteTasks | undefined,
): NonNullable<AgentNoteDecisionState['heldTasks']> {
  const { source } = note;
  const taskId = sourceTaskId(note);
  const task = taskId !== undefined ? tasks?.get(taskId) : undefined;
  const by = task?.escalatedBy;

  return taskId !== undefined &&
    task !== undefined &&
    by !== undefined &&
    isAttemptNoteSource(source) &&
    source.step === by.step &&
    source.attempt === by.attempt &&
    source.attemptId === by.attemptId
    ? [{ taskId, taskTitle: task.title }]
    : [];
}

/**
 * Whether a note's effective state depends on its Specification's Tasks: it has a resolution naming
 * a Task (derived plan or reopen), it is, or was, about a Task (effective target fallback), it was
 * planned or postponed, or it is a decision request a Task's attempt raised (`heldTasks`).
 */
export function needsTaskStatuses(note: AgentNote, events: readonly AgentNoteEvent[]): boolean {
  return (
    note.target.taskId !== undefined ||
    (isDecisionRequest(events) && sourceTaskId(note) !== undefined) ||
    events.some(
      (event) =>
        isPlanningEventChange(event.change) ||
        (event.change.kind === 'resolve' &&
          AGENT_NOTE_TASK_RESOLUTIONS.includes(event.change.resolution)) ||
        (event.change.kind === 'retarget' && event.change.targetTaskId !== null),
    )
  );
}

/** A fallback reason as the rest of a sentence about its Task ("…, which was cancelled"). */
export const FALLBACK_WORDS = {
  'task-removed': 'was removed',
  'task-cancelled': 'was cancelled',
  'task-finished': 'has finished',
} as const;

/**
 * Why a Task will not handle a note about it: not registered, cancelled, or its run finished
 * (`undefined`: it still will). A note is never added or moved to such a Task (#374).
 */
export function notHandledBy(task: NoteTask | undefined): string | undefined {
  if (task === undefined) {
    return 'is not a Task of the Specification';
  }

  return task.status === 'cancelled' ? 'was cancelled' : task.finished ? 'has finished' : undefined;
}

type NoteTask = AgentNoteTasks extends ReadonlyMap<string, infer T> ? T : never;

/** How far a Task a note is given to is. */
function progressOf(task: NoteTask): AgentNotePlanTaskProgress {
  return task.finished
    ? 'finished'
    : task.status === 'draft' || task.status === 'on-hold'
      ? task.status
      : task.started
        ? 'in-progress'
        : 'waiting';
}

/** A Task a note was given to at `since`: how far it is, and whether its agents work on the note. */
const planTaskOf = (task: NoteTask | undefined, since: string): PlanTaskFacts => ({
  progress: task === undefined ? 'finished' : progressOf(task),
  ...(task?.agentStartedAt !== undefined && task.agentStartedAt > since
    ? { inWork: true as const }
    : {}),
});

type PlanTaskFacts = Pick<
  NonNullable<AgentNoteState['plan']>['tasks'][number],
  'progress' | 'inWork'
>;

/**
 * When a note about `taskId` became that Task's work: its last move or reopening, else its creation.
 * An agent of the Task that reopens it takes back what its Task said: the work was the Task's before.
 */
const aboutTaskSince = (note: AgentNote, own: readonly AgentNoteEvent[], taskId: string): string =>
  own.findLast(
    (event) =>
      event.change.kind === 'retarget' ||
      (event.change.kind === 'reopen' && authorTaskId(event) !== taskId),
  )?.at ?? note.createdAt;

/** Whether nothing is left to work on: the Specification has Tasks, and every one of them ended. */
export const everyTaskEnded = (tasks: AgentNoteTasks): boolean =>
  tasks.size > 0 &&
  [...tasks.values()].every((task) => task.finished || task.status === 'cancelled');

/**
 * As {@link everyTaskEnded}, for an agent drafting Tasks after the others ended: its draft has no
 * work yet, so it must not send the notes that came back into it away again.
 */
export const onlyDraftsLeft = (tasks: AgentNoteTasks): boolean =>
  everyTaskEnded(new Map([...tasks].filter(([, task]) => task.status !== 'draft')));

/** Why an open note about `taskId` is effectively about the whole Specification, if it is. */
function fallbackOf(taskId: string, tasks: AgentNoteTasks): AgentNoteState['fallback'] {
  const task = tasks.get(taskId);
  if (task === undefined) {
    return { reason: 'task-removed', taskId };
  }

  if (task.status === 'cancelled' || task.finished) {
    return {
      reason: task.status === 'cancelled' ? 'task-cancelled' : 'task-finished',
      taskId,
      taskTitle: task.title,
    };
  }

  return undefined;
}

/**
 * A note with its state and history. `events` are the note's own events (others are ignored);
 * `tasks` the Specification's Tasks, needed only when {@link needsTaskStatuses} says so (without
 * them neither a derived reopen nor a target fallback is possible, so the caller passes them then).
 */
export function foldAgentNote(
  note: AgentNote,
  events: readonly AgentNoteEvent[],
  tasks?: AgentNoteTasks,
): AgentNoteEntry {
  const own = events.filter((event) => event.noteId === note.id).sort(byEventTime);
  const heads = noteHeads(own);
  if (own.length > 0 && heads.length === 0) {
    corrupt(note);
  }

  const stateOf = recordedStates(note, own);
  const headStates = heads.map(stateOf);
  const recorded = combined(headStates, { ...OPEN, target: note.target });
  const byId = new Map(own.map((event) => [event.id, event]));
  const last = own.at(-1);
  let status = recorded.status;
  let reopened: AgentNoteState['reopened'];
  let plan: AgentNoteState['plan'];
  const decided =
    recorded.statusEventId !== undefined ? byId.get(recorded.statusEventId) : undefined;
  const change = decided?.change;
  if (
    recorded.status === 'done' &&
    tasks !== undefined &&
    change?.kind === 'resolve' &&
    change.taskId !== undefined
  ) {
    const task = tasks.get(change.taskId);
    if (task !== undefined && task.status !== 'cancelled' && !task.finished) {
      status = 'open';
      plan = {
        by: 'resolution',
        tasks: [
          {
            taskId: change.taskId,
            taskTitle: task.title,
            ...planTaskOf(task, decided?.at ?? note.createdAt),
          },
        ],
      };
    } else {
      // A Task's end never closes a note. The current title while the Task is registered, else the one the resolution stored.
      const taskTitle = task?.title ?? change.taskTitle;
      status = 'open';
      reopened = {
        reason:
          task === undefined
            ? 'task-removed'
            : task.status === 'cancelled'
              ? 'task-cancelled'
              : 'task-finished',
        taskId: change.taskId,
        ...(taskTitle !== undefined ? { taskTitle } : {}),
      };
    }
  }

  // A decision request is always about the whole Specification (#328 S2): it never falls back.
  const decisionRequest = isDecisionRequest(own);
  // Only open work falls back: a handled note keeps the target it was handled about.
  const openWork = !decisionRequest && status === 'open' && plan === undefined;
  let fallback: AgentNoteState['fallback'];
  if (openWork && tasks !== undefined && recorded.plan !== undefined) {
    const { eventId, taskIds, titles, handled } = recorded.plan;
    const since = byId.get(eventId)?.at ?? note.createdAt;
    const parts = taskIds.map((taskId, index) => ({
      taskId,
      title: titles[index] ?? taskId,
      handled: handled.some((part) => part.taskId === taskId),
    }));
    const lost = parts.find((part) => !part.handled && fallbackOf(part.taskId, tasks));
    if (lost !== undefined) {
      fallback = { taskTitle: lost.title, ...fallbackOf(lost.taskId, tasks)! };
    } else {
      plan = {
        by: 'plan',
        tasks: parts.map((part) => {
          const task = tasks.get(part.taskId);

          return {
            taskId: part.taskId,
            taskTitle: task?.title ?? part.title,
            ...planTaskOf(task, since),
            ...(part.handled ? { handled: true as const } : {}),
          };
        }),
      };
    }
  } else if (openWork && tasks !== undefined && recorded.target.taskId !== undefined) {
    const { taskId } = recorded.target;
    fallback = fallbackOf(taskId, tasks);
    const task = tasks.get(taskId);
    if (
      task !== undefined &&
      fallback === undefined &&
      reopened === undefined &&
      !recorded.disputed
    ) {
      plan = {
        by: 'target',
        tasks: [
          { taskId, taskTitle: task.title, ...planTaskOf(task, aboutTaskSince(note, own, taskId)) },
        ],
      };
    }
  }

  // Said only while it is the last word on the note.
  const said =
    status === 'open' && plan === undefined && reopened === undefined && fallback === undefined
      ? recorded.declined
      : undefined;
  const saidTitle = said !== undefined ? tasks?.get(said.taskId)?.title : undefined;
  const closing = plan?.tasks.find((task) => !task.handled)?.taskId;
  const state: AgentNoteState = {
    status,
    storedStatus: recorded.status,
    target:
      closing !== undefined
        ? { taskId: closing }
        : fallback !== undefined || decisionRequest
          ? {}
          : recorded.target,
    revision: heads.at(-1)?.id ?? note.id,
    changedAt: last?.at ?? note.createdAt,
    ...(recorded.statusEventId !== undefined ? { statusEventId: recorded.statusEventId } : {}),
    ...(reopened !== undefined ? { reopened } : {}),
    ...(fallback !== undefined ? { fallback } : {}),
    ...(said !== undefined
      ? { declined: { ...said, ...(saidTitle !== undefined ? { taskTitle: saidTitle } : {}) } }
      : {}),
    ...(heads.length > 1
      ? {
          diverged: {
            heads: heads.map((head, index) => ({
              eventId: head.id,
              status: headStates[index]!.status,
              target: headStates[index]!.target,
            })),
          },
        }
      : {}),
    ...(decisionRequest
      ? {
          decision: decisionStateOf(
            note,
            own,
            recorded,
            status === 'open' && plan === undefined,
            tasks,
          ),
        }
      : {}),
    ...(plan !== undefined ? { plan } : {}),
    ...(recorded.postponed !== undefined && !decisionRequest
      ? {
          postponed: {
            ...recorded.postponed,
            ...(recorded.postponed.until === 'later' && tasks !== undefined && everyTaskEnded(tasks)
              ? { due: true as const }
              : {}),
          },
        }
      : {}),
  };

  return { note, state, events: own };
}

/**
 * Whether an agent of `taskId` stated the outcome of a note given to that Task, or its part of the
 * plan, and nothing changed it since: an agent of the Task may take it back (`reopen`).
 */
export function statedByTask(
  note: AgentNote,
  events: readonly AgentNoteEvent[],
  taskId: string,
): boolean {
  const own = events.filter((event) => event.noteId === note.id);
  const recorded = combined(noteHeads(own).map(recordedStates(note, own)), {
    ...OPEN,
    target: note.target,
  });

  return withdrawn(recorded, taskId) !== undefined;
}

/** How far a Task's run is, from its position (none: it never started) and its attempts. */
function progressFacts(
  position: ReturnType<typeof taskPosition> | undefined,
  run: ExecutionTask['run'],
): Pick<NoteTask, 'finished' | 'started' | 'agentStartedAt'> {
  const agentStartedAt = run?.attempts.findLast(
    (attempt) => agentAttemptBindingOf(attempt) !== undefined,
  )?.startedAt;
  const finished = position?.state === 'terminal';

  return {
    finished,
    ...(position !== undefined && position.state !== 'not-started'
      ? { started: true as const }
      : {}),
    ...(agentStartedAt !== undefined ? { agentStartedAt } : {}),
  };
}

/**
 * The registered Tasks of a snapshot with their status, title and whether their run ended. `planned`
 * replaces them with the Tasks as a planned change leaves them (a finish's cancelled drafts, its
 * own Task's ended run), so a check judges the notes in the state after the change.
 */
export function noteTasksOf(
  snapshot: ExecutionSnapshot,
  planned: readonly ExecutionTask[] = [],
): AgentNoteTasks {
  const manifests = new Map(snapshot.manifests.map((entry) => [entry.value.id, entry.value]));
  const runs = new Map(snapshot.runs.map((entry) => [entry.value.taskId, entry.value.run]));
  const tasks = new Map(
    (snapshot.index?.value.tasks ?? []).flatMap(({ id }) => {
      const manifest = manifests.get(id);
      const run = runs.get(id);
      const escalatedBy = manifest && escalatedByOf(manifest, run);

      return manifest === undefined
        ? []
        : [
            [
              id,
              {
                status: manifest.status,
                title: manifest.title,
                ...progressFacts(run?.position, run),
                ...(escalatedBy ? { escalatedBy } : {}),
              },
            ] as const,
          ];
    }),
  );
  for (const task of planned) {
    const escalatedBy = escalatedByOf(task, task.run);
    tasks.set(task.taskId, {
      status: task.status,
      title: task.title,
      ...progressFacts(taskPosition(task), task.run),
      ...(escalatedBy ? { escalatedBy } : {}),
    });
  }

  return tasks;
}
