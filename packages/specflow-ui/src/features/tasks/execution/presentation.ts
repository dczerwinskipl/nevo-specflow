import type { TFunction } from 'i18next';
import {
  agentDisplayName,
  type AgentTitleCatalogue,
  type AgentNameSource,
} from '../../../shared/agents/agentDisplayName';
import type {
  DocumentGateStatus,
  GateStatus,
  OpenTask,
  UndecidedTask,
  ConflictingDecision,
  WorkflowActionProjection,
  WorkflowActor,
  WorkflowOutline,
} from '@nevo/specflow-contracts/workflow';
import type { ProgressPosition } from '@nevo/ui';
import { TASK_MAIN_DOCUMENT, type TransitionVerdict } from '@nevo/specflow-contracts/documents';
import { translateMessage } from '../../../i18n/message';
import { draftsGateNeed } from '../../documents';

/** The recorded identity of the trusted local person (no authentication configured). */
const TRUSTED_LOCAL_ACTOR = 'runtime:trusted-local';

/** Who is looking: the session's user id and the actor id the CLI records for this machine's user. */
export interface Viewer {
  readonly userId?: string;
  readonly localActorId?: string;
}

/** Whether a recorded person is the one who looks. */
export const isViewer = (actorId: string, viewer: Viewer): boolean =>
  actorId === TRUSTED_LOCAL_ACTOR ||
  (viewer.userId !== undefined && actorId === `user:${viewer.userId}`) ||
  (viewer.localActorId !== undefined && actorId === viewer.localActorId);

/**
 * A person as recorded (`user:ann`, `local:ann`): "you" for the viewer (their user id, or, without
 * required authentication, the CLI's `local:<os-user>` of this machine) or the trusted local person,
 * else the id without its identity-source prefix (the id itself is shown as it is).
 */
export function personLabel(t: TFunction, actorId: string, viewer: Viewer = {}): string {
  if (isViewer(actorId, viewer)) {
    return t('workflowExecution.actor.you');
  }

  return actorId.replace(/^(local|user):/, '');
}

/**
 * A name that stands alone ("Approved · you · 2 minutes ago"). The shared "you" is worded to follow
 * "by" ("przez ciebie"), so the viewer gets the word for this place.
 */
export const nameAlone = (t: TFunction, name: string): string =>
  name === t('workflowExecution.actor.you') ? t('workflowExecution.actor.youAlone') : name;

/** The titles a Session carries for what it ran, as the Runtime names them. */
export interface SessionTitles {
  readonly providerTitle?: string | undefined;
  readonly modelTitle?: string | undefined;
  /** The model's effort the Session runs with ("high"). */
  readonly effort?: string | undefined;
}

/** Where an agent's name comes from ({@link agentDisplayName}): its Session, then the catalogue. */
export interface AgentTitles {
  readonly catalogue?: AgentTitleCatalogue | undefined;
  readonly session?: ((sessionId: string) => SessionTitles | undefined) | undefined;
}

/**
 * Who acted, as recorded: a person by {@link personLabel}, an agent by {@link agentDisplayName}
 * (the titles its attempt recorded, else its Session's, else the catalogue's).
 */
export function actorLabel(
  t: TFunction,
  actor: WorkflowActor,
  viewer: Viewer = {},
  titles: AgentTitles = {},
): string {
  if (actor.class === 'human') {
    return personLabel(t, actor.details.actorId, viewer);
  }

  return agentDisplayName(agentOfActor(actor, titles));
}

/** An agent actor with the titles it is named by, for {@link agentDisplayName}. */
export function agentOfActor(
  actor: Extract<WorkflowActor, { class: 'agent' }>,
  titles: AgentTitles = {},
): AgentNameSource {
  const session = actor.details.sessionId ? titles.session?.(actor.details.sessionId) : undefined;

  return {
    provider: actor.details.provider,
    providerTitle: actor.details.providerTitle ?? session?.providerTitle,
    model: actor.details.model,
    modelTitle: actor.details.modelTitle ?? session?.modelTitle,
    // The attempt records no effort; its Session runs with the one chosen at the start.
    effort: session?.effort,
    catalogue: titles.catalogue,
  };
}

/** `needs-changes` -> `Needs changes`: the fallback for an id that has no label. */
export function humanizeId(id: string): string {
  const words = id.replace(/[-_.]+/g, ' ').trim();

  return words ? words[0]!.toUpperCase() + words.slice(1) : id;
}

/** A transition as people read it: its label, its result, else its id made readable. */
export function transitionLabel(transition: {
  readonly id: string;
  readonly label?: string;
  readonly result?: string;
}): string {
  return transition.label ?? transition.result ?? humanizeId(transition.id);
}

/**
 * Whether a result sends the judged work back, such as a review that requested changes: the next
 * attempt must act on it. It reads in the attention tone wherever it appears (the Last hand-off, the
 * attempt history and the Feedback view); any other result reads as done. The Engine's verdict alone
 * decides it, never the result's name, its label or the feedback it needs.
 */
export function returnsWork(verdict: TransitionVerdict | undefined): boolean {
  return verdict === 'returns';
}

const sameDay = (a: Date, b: Date) =>
  a.getFullYear() === b.getFullYear() &&
  a.getMonth() === b.getMonth() &&
  a.getDate() === b.getDate();

/**
 * A recorded time as people say it: `Today 11:40`, `Yesterday 17:20`, else a short date and time.
 * With `timeOnlyToday`, a time today is just `11:40` (the Now block's running attempt). An
 * unreadable value is shown as it is.
 */
export function formatWhen(
  t: TFunction,
  at: string,
  locale: string,
  options: { readonly now?: Date; readonly timeOnlyToday?: boolean } = {},
): string {
  const date = new Date(at);
  if (Number.isNaN(date.getTime())) {
    return at;
  }

  const now = options.now ?? new Date();
  const time = new Intl.DateTimeFormat(locale, { timeStyle: 'short' }).format(date);
  if (sameDay(date, now)) {
    return options.timeOnlyToday ? time : t('workflowExecution.time.today', { time });
  }

  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (sameDay(date, yesterday)) {
    return t('workflowExecution.time.yesterday', { time });
  }

  return new Intl.DateTimeFormat(locale, {
    month: 'short',
    day: 'numeric',
    ...(date.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' }),
    hour: 'numeric',
    minute: '2-digit',
  }).format(date);
}

/**
 * A span of time as the history shows it: "Nov 13, 12:52 PM – 1:15 PM" (the end carries its date
 * only when it is another day).
 */
export function formatRange(t: TFunction, from: string, to: string, locale: string): string {
  const start = formatWhen(t, from, locale);
  const a = new Date(from);
  const b = new Date(to);
  if (Number.isNaN(a.getTime()) || Number.isNaN(b.getTime())) {
    return start;
  }

  const end = sameDay(a, b)
    ? new Intl.DateTimeFormat(locale, { timeStyle: 'short' }).format(b)
    : formatWhen(t, to, locale);

  return `${start} – ${end}`;
}

export interface PreviewStep {
  readonly id: string;
  readonly title: string;
  readonly next: readonly string[];
}

/**
 * What changed between the workflow the owner confirmed and the one a start would pin now, one
 * sentence each: added, removed and renamed steps, and steps whose transitions lead elsewhere.
 */
export function workflowChanges(
  t: TFunction,
  before: readonly PreviewStep[],
  after: readonly PreviewStep[],
): string[] {
  const old = new Map(before.map((step) => [step.id, step]));
  const now = new Map(after.map((step) => [step.id, step]));
  const changes: string[] = [];
  after.forEach((step, index) => {
    const previous = old.get(step.id);
    if (!previous) {
      const preceding = after[index - 1]?.title;
      changes.push(
        preceding
          ? t('workflowExecution.change.addedAfter', { step: step.title, after: preceding })
          : t('workflowExecution.change.added', { step: step.title }),
      );
    } else if (previous.title !== step.title) {
      changes.push(t('workflowExecution.change.renamed', { from: previous.title, to: step.title }));
    } else if (previous.next.join() !== step.next.join()) {
      changes.push(t('workflowExecution.change.transitions', { step: step.title }));
    }
  });
  for (const step of before) {
    if (!now.has(step.id)) {
      changes.push(t('workflowExecution.change.removed', { step: step.title }));
    }
  }

  return changes;
}

/**
 * The Tasks a result waits for, open (a completion) or undecided (the entry of a wait step), in
 * running text (`api is in progress, screen waits for other tasks`), with the cause words of the
 * stuck explanation.
 */
export function openTasksText(
  t: TFunction,
  tasks: readonly (OpenTask | Pick<UndecidedTask, 'taskId' | 'cause'>)[],
): string {
  return tasks
    .map((task) => `${task.taskId} ${t(`taskOverview.stuck.cause.${task.cause}`)}`)
    .join(', ');
}

/** The Task decisions of a waiting result their Tasks no longer allow, in running text (`api was cancelled`). */
export function conflictingDecisionsText(
  t: TFunction,
  conflicts: readonly ConflictingDecision[],
): string {
  return conflicts
    .map(({ taskId, cause, current }) => {
      const now = cause === 'status' ? (current ?? 'missing') : cause;

      return `${taskId} ${t(`workflowExecution.confirmation.conflict.${now}`)}`;
    })
    .join(', ');
}

/** The result waits for Tasks, not for its gates: they must be closed, or decided, first. */
export function waitsForTasks(transition: { readonly unavailable?: string }): boolean {
  return transition.unavailable === 'tasks-open' || transition.unavailable === 'tasks-undecided';
}

/** One "Done when" list: the gates a result needs, named by the result when results differ. */
export interface DoneWhenGroup {
  /** The result these gates are for, when another result needs other gates. */
  readonly result?: string;
  readonly gates: readonly GateStatus[];
}

/** The Now's "Done when": the active step's exit gates and, for a Task, where the work goes next. */
export interface DoneWhen {
  readonly groups: readonly DoneWhenGroup[];
  /** The step the finished work goes to ("Then: Review"), when every result leads there. */
  readonly then?: string;
}

const gateKey = (gates: readonly GateStatus[]) =>
  gates
    .map((gate) => gate.id)
    .sort()
    .join('\n');

/**
 * What finishes the active step, from the step's results (`position.exits`, read whoever runs the
 * attempt; never a step id): every exit gate, met or not, once when all results need the same
 * gates, else per result that needs any. A result the finish says waits for open or undecided Tasks is left out
 * (Now names those Tasks; meeting its gates would not help). `withThen` adds the step all results
 * lead to (a Task's Now; the Specification's track says it).
 */
export function doneWhen(
  projection: Pick<WorkflowActionProjection, 'position' | 'actions'>,
  options: { readonly withThen?: boolean } = {},
): DoneWhen | undefined {
  const { position } = projection;
  if (position.kind !== 'active') {
    return undefined;
  }

  const waiting = new Set(
    (projection.actions.finish?.transitions ?? [])
      .filter(waitsForTasks)
      .map((transition) => transition.id),
  );
  const transitions = position.exits.filter((exit) => !waiting.has(exit.id));
  const gated = transitions.filter((transition) => (transition.gates ?? []).length > 0);
  const sameGates =
    gated.length === transitions.length &&
    new Set(gated.map((transition) => gateKey(transition.gates ?? []))).size <= 1;
  const groups: DoneWhenGroup[] = sameGates
    ? gated.slice(0, 1).map((transition) => ({ gates: transition.gates ?? [] }))
    : gated.map((transition) => ({
        result: transitionLabel(transition),
        gates: transition.gates ?? [],
      }));
  // Every result leads to the same step: that step is where the work goes.
  const first = transitions[0];
  const target = first?.target.kind === 'step' ? first.target.step : undefined;
  const then =
    options.withThen &&
    target !== undefined &&
    transitions.every(
      (transition) => transition.target.kind === 'step' && transition.target.step === target,
    )
      ? first?.targetTitle
      : undefined;
  if (groups.length === 0 && then === undefined) {
    return undefined;
  }

  return { groups, ...(then !== undefined ? { then } : {}) };
}

/**
 * The fix of an unmet document gate whose document exists: "Open behaviour.md" and, when sections
 * are missing, what to add to finish. Shared by the Specification and the Task Now.
 */
export function documentGateFix(
  t: TFunction,
  gate: DocumentGateStatus,
  name: string,
): { readonly label: string; readonly hint?: string } {
  const sections =
    gate.status === 'unsatisfied' && gate.reason === 'sections-missing'
      ? (gate.missingSections ?? [])
      : [];

  return {
    label: t('workflowExecution.now.openDocument', { name }),
    ...(sections.length > 0
      ? {
          hint: t('workflowExecution.now.addSectionsToFinish', {
            count: sections.length,
            sections: sections.join(', '),
            name,
          }),
        }
      : {}),
  };
}

/**
 * The fix of an unmet `drafts` gate: open the first failing draft Task (the gate lists them in Task
 * id order), where its Task scope row offers Edit and Use as scope. On the Task scope (the Task's
 * main document) it reads "Prepare scope" and, while every failing draft holds only its initial
 * content, says what to do there; for another document type it reads "Open task" and names that
 * document with every condition the gate declares ("To finish, each listed task needs a Test plan
 * document with a Verification section, written or its initial content accepted."). Undefined for
 * any other gate. Built from the gate's facts only, never from a step id.
 */
export function draftsGateFix(
  t: TFunction,
  gate: GateStatus,
): { readonly taskId: string; readonly label: string; readonly hint?: string } | undefined {
  const drafts =
    gate.type === 'document' && gate.status === 'unsatisfied' && gate.scope.kind === 'drafts'
      ? gate.drafts
      : [];
  const first = drafts?.[0];
  if (!drafts || !first) {
    return undefined;
  }

  if (gate.type !== 'document') {
    return undefined;
  }

  const scope = gate.documentType === TASK_MAIN_DOCUMENT.type;
  const need = draftsGateNeed(gate);
  const hint =
    need !== undefined
      ? translateMessage(t, need)
      : drafts.every((draft) => draft.reason === 'content-baseline')
        ? t('workflowExecution.now.draftsScopeToFinish', { count: drafts.length })
        : undefined;

  return {
    taskId: first.taskId,
    label: scope
      ? t('workflowExecution.now.prepareScope')
      : t('workflowExecution.now.openFirstTask'),
    ...(hint !== undefined ? { hint } : {}),
  };
}

/**
 * The fix of an unmet `notes` gate: "Open notes" (the Notes page, on its Open filter, where each
 * note is resolved, rejected or moved to a Task) and what to do there to finish: resolve or reject
 * each open note, or (a gate on the notes about the whole Specification) move it to a Task that
 * will handle it. Undefined for any other gate and for a met one.
 */
export function notesGateFix(
  t: TFunction,
  gate: GateStatus,
): { readonly label: string; readonly hint: string } | undefined {
  if (gate.type !== 'notes' || gate.status === 'satisfied') {
    return undefined;
  }

  return {
    label: t('workflowExecution.now.openNotes'),
    hint: t(
      gate.unreadable?.length && !gate.openCount
        ? 'workflowExecution.now.notesToFinishUnreadable'
        : gate.noteScope === 'all'
          ? 'workflowExecution.now.notesToFinishAll'
          : 'workflowExecution.now.notesToFinishSpecification',
    ),
  };
}

/**
 * Where the run is among the declared steps: "Step 2 of 7 · next: Design the solution", or
 * "Step 7 of 7" at the last one. None before the first start (Now says "First step · …") and once
 * the run ended.
 */
export function progressLine(
  t: TFunction,
  outline: WorkflowOutline | undefined,
): string | undefined {
  const current = outline?.current;
  if (!outline || !current) {
    return undefined;
  }

  return outline.next
    ? t('workflowExecution.now.progressNext', {
        position: current.position,
        total: outline.stepCount,
        next: outline.next.title,
      })
    : t('workflowExecution.now.progress', { position: current.position, total: outline.stepCount });
}

/**
 * The quiet line of a running attempt: "In progress since 11:18 · started by you". The attempt is
 * named only from the second one on ("Attempt 2 · in progress since …"): a first attempt is the
 * normal case and says nothing.
 */
export function attemptLine(
  t: TFunction,
  attempt: { readonly number: number; readonly since: string; readonly actor: string },
): string {
  return attempt.number > 1
    ? t('workflowExecution.now.activeAttempt', {
        attempt: attempt.number,
        since: attempt.since,
        actor: attempt.actor,
      })
    : t('workflowExecution.now.active', { since: attempt.since, actor: attempt.actor });
}

/** The step track of a Specification's Now: the DS Progress position and its two labels. */
export interface StepTrack {
  readonly position: ProgressPosition;
  readonly total: number;
  /** The full position ("Step 4 of 7 · next: Review the breakdown"), the count's tooltip. */
  readonly label: string;
  /** The short position beside the step's title ("Step 4 of 7", "7 steps", "All 7 steps"). */
  readonly count: string;
  /** The track's accessible name ("Step 4 of 7: Break the solution down"). */
  readonly ariaLabel: string;
}

/**
 * Where a run sits among its declared steps, as facts both screens have: at a step (`current`, with
 * the next step's title when known), before the first start (`not-started`, the first step) or
 * `completed`. The Overview's Now reads them from the outline, a Specifications list row from the
 * list's workflow position.
 */
export type TrackFacts =
  | {
      readonly kind: 'current';
      readonly position: number;
      readonly total: number;
      readonly title: string;
      readonly next?: string;
    }
  | { readonly kind: 'not-started'; readonly total: number; readonly firstStep: string }
  | { readonly kind: 'completed'; readonly total: number };

/** The step track of {@link TrackFacts}: one wording for the Overview's Now and the list rows. */
export function positionTrack(t: TFunction, facts: TrackFacts): StepTrack {
  const { total } = facts;
  switch (facts.kind) {
    case 'current': {
      const count = t('workflowExecution.now.progress', { position: facts.position, total });

      return {
        position: { state: 'current', step: facts.position },
        total,
        label:
          facts.next !== undefined
            ? t('workflowExecution.now.progressNext', {
                position: facts.position,
                total,
                next: facts.next,
              })
            : count,
        count,
        ariaLabel: t('workflowExecution.now.track.current', {
          position: facts.position,
          total,
          title: facts.title,
        }),
      };
    }

    case 'not-started':
      return {
        position: { state: 'not-started' },
        total,
        label: t('workflowExecution.now.firstStep', { title: facts.firstStep }),
        count: t('workflowExecution.now.track.steps', { count: total }),
        ariaLabel: t('workflowExecution.now.track.notStarted', { total, title: facts.firstStep }),
      };
    case 'completed': {
      const label = t('workflowExecution.now.track.completed', { total });

      return {
        position: { state: 'completed' },
        total,
        label,
        count: t('workflowExecution.now.track.allSteps', { count: total }),
        ariaLabel: label,
      };
    }
  }
}

/**
 * Where the run sits among its declared steps, from the outline only: at a step, before the first
 * start (the first step outlined) or completed. None without an outline and for an abandoned run
 * (the outline no longer says where it stopped).
 */
export function stepTrack(
  t: TFunction,
  projection: Pick<WorkflowActionProjection, 'outline' | 'position'>,
): StepTrack | undefined {
  const { outline, position } = projection;
  if (!outline || outline.stepCount <= 0) {
    return undefined;
  }

  const total = outline.stepCount;
  if (outline.current) {
    return positionTrack(t, {
      kind: 'current',
      position: outline.current.position,
      total,
      title: outline.current.title,
      ...(outline.next ? { next: outline.next.title } : {}),
    });
  }

  const firstStepTitle =
    position.kind === 'not-started' || position.kind === 'blocked'
      ? position.preview?.firstStepTitle
      : undefined;
  if (firstStepTitle !== undefined) {
    return positionTrack(t, { kind: 'not-started', total, firstStep: firstStepTitle });
  }

  return position.kind === 'terminal' && position.outcome === 'completed'
    ? positionTrack(t, { kind: 'completed', total })
    : undefined;
}

/**
 * A button-styled secondary action of the Overview's Now: Finish step beside an unmet gate's action,
 * New task, or the action of an unmet exit gate.
 */
export type NowSecondary =
  | { readonly kind: 'finish' }
  | { readonly kind: 'new-task' }
  | { readonly kind: 'gate'; readonly gate: GateStatus };

/** What the Overview's Now offers beside (or instead of) its main action. */
export interface NowActionPlan {
  /** The one button-styled secondary action, if any. */
  readonly secondary?: NowSecondary;
  /**
   * New task when it is not the secondary: `primary` when Now has no main action (it is then the
   * only action), `quiet` (a ghost button, one tap) beside an unmet gate's action and Finish step.
   */
  readonly newTask?: 'primary' | 'quiet';
}

/**
 * The actions around the Overview Now's main action, from projection facts only (never a step id).
 * New task is offered at an active step that produces Tasks while a Task may be created, and it is
 * never dropped:
 * - main `finish`: New task is the secondary; at another step, an unmet exit gate's action is;
 * - main `gate` (Open behaviour.md): Finish step is the secondary, New task stays as a quiet button;
 * - main `none` (Finish step is unavailable): New task is the only action, primary-styled;
 * - main `start` or `other` (a lifecycle or Close action), or no active step: nothing.
 */
export function nowActionPlan(
  projection: Pick<WorkflowActionProjection, 'position' | 'actions' | 'specification'>,
  main: 'start' | 'finish' | 'gate' | 'other' | 'none',
  hasGateAction: (gate: GateStatus) => boolean,
): NowActionPlan {
  const { position, actions, specification } = projection;
  const newTask =
    position.kind === 'active' &&
    position.step.produces === 'tasks' &&
    specification?.createTask.kind === 'allowed';

  switch (main) {
    case 'gate':
      return { secondary: { kind: 'finish' }, ...(newTask ? { newTask: 'quiet' as const } : {}) };
    case 'none':
      return newTask ? { newTask: 'primary' } : {};
    case 'finish': {
      if (newTask) {
        return { secondary: { kind: 'new-task' } };
      }

      const gate = (actions.finish?.transitions ?? [])
        .filter((transition) => !waitsForTasks(transition))
        .flatMap((transition) => transition.gates ?? [])
        .find((candidate) => candidate.status === 'unsatisfied' && hasGateAction(candidate));

      return gate && position.kind === 'active' ? { secondary: { kind: 'gate', gate } } : {};
    }

    default:
      return {};
  }
}
