import type {
  ActiveWork,
  RecentResult,
  TaskListResponse,
  TaskListRow,
} from '@nevo/specflow-contracts/specs/workspace';
import type { CheckoutHold } from '@nevo/specflow-contracts/workflow';
import { returnsWork } from '../presentation';

/**
 * The NOW grammar of the Specification Overview and the Task screen, as pure presentation rules:
 * the groups and their order, the bounds, the Next composition from the Tasks list and the one
 * primary command of a page. Every NOW surface uses these; none decides it again.
 */

/** The work groups, in the order NOW renders them. An empty group never renders. */
export const NOW_GROUPS = ['needs-you', 'in-progress', 'next'] as const;
export type NowGroupId = (typeof NOW_GROUPS)[number];

/** In progress shows this many rows, then "Show N more" expands it in place. */
export const IN_PROGRESS_VISIBLE = 4;
/** Next suggests at most this many work items in total (owner decision O6). */
export const NEXT_LIMIT = 3;

/** A Task's open attempt needs the owner (Needs you), else it is work in progress. */
export function activeWorkGroup(work: Pick<ActiveWork, 'needsOwner'>): NowGroupId {
  return work.needsOwner ? 'needs-you' : 'in-progress';
}

/**
 * The work whose unknown outcome holds every agent start in the checkout. An attempt without a record
 * here is none: it holds the checkout only while a claim does, which the projection tells (`checkoutHold`).
 */
export function holdingUnknownWork<Work extends Pick<ActiveWork, 'state' | 'unrecorded'>>(
  works: readonly Work[],
): Work | undefined {
  return works.find((work) => work.state === 'outcome-unknown' && !work.unrecorded);
}

/**
 * A Needs you row shows the attempt whose unknown outcome holds the checkout: it says what waits and
 * offers Check outcome and the Session, so the note about the hold would only repeat it.
 */
export function showsUnknownHold(
  hold: CheckoutHold | undefined,
  specId: string,
  works: readonly ActiveWork[],
): boolean {
  return (
    hold?.kind === 'agent-outcome-unknown' &&
    'subject' in hold &&
    hold.subject.specId === specId &&
    works.some(
      (work) =>
        work.needsOwner &&
        work.state === 'outcome-unknown' &&
        !work.unrecorded &&
        work.taskId === hold.subject.taskId &&
        work.sessionId === hold.sessionId,
    )
  );
}

/**
 * What a Next row says about its Task:
 *
 * - `fresh`: the Task has not started ("Ready to start");
 * - `continuation` with `step`: its newest result handed it to that step ("Ready for review");
 * - `continuation` with `changesRequested`: its newest result was a result that returns the work or a rejection
 *   ("Changes requested", View feedback when the result has feedback);
 * - `continuation` alone: no recent result names it (older than the newest results the workspace
 *   holds), or its newest result handed it to another step than the one now ready (an owner's
 *   return since), so it reads "Ready for the next step", without a mark and without View feedback.
 */
export type NextLabel =
  | { readonly kind: 'fresh' }
  | { readonly kind: 'continuation'; readonly step: string }
  | { readonly kind: 'changes-requested'; readonly result?: RecentResult }
  | { readonly kind: 'next-step' };

export interface NextRow {
  readonly taskId: string;
  readonly title: string;
  /** The Task's type ("Implementation"), the row's first fact. */
  readonly typeTitle: string;
  /** The ready step of a continuation (its id), as the Tasks list's position names it. */
  readonly stepId?: string;
  /**
   * The step the row names: a continuation's ready step by its title (its result's, else the Task
   * type's); absent for a fresh start, whose first step the Tasks list read does not name.
   */
  readonly stepTitle?: string;
  readonly label: NextLabel;
  /** Only a person may do its next step (the step has no agent executor, `human-step`). */
  readonly humanOnly: boolean;
  /** Compact recommended execution from the Task list read model when available. */
  readonly nextExecution?: NonNullable<TaskListRow['nextExecution']>;
}

export interface NextWork {
  /** At most {@link NEXT_LIMIT}: continuations first, then fresh starts, each in list order. */
  readonly rows: readonly NextRow[];
  /** Eligible Tasks of `NextApart.needsOwner`, all of them: they stand in Needs you instead. */
  readonly needsOwner?: readonly NextRow[];
  /** Every eligible Task (the group's count; "View all" when it exceeds the rows). */
  readonly count: number;
  /** Eligible started Tasks ready to continue: not in the Tasks page's "Ready to start" group. */
  readonly continuations?: number;
}

/** A Task's newest result among the workspace's recent results (they are newest first). */
function newestResultOf(taskId: string, recent: readonly RecentResult[]): RecentResult | undefined {
  return recent.find((item) => item.subject.kind === 'task' && item.subject.taskId === taskId);
}

/** Whether a result asks for changes: a result that returns the work, or the owner's rejection. */
export function requestsChanges(result: RecentResult): boolean {
  return result.confirmation?.state === 'rejected' || returnsWork(result.transition.verdict);
}

/** The step a result handed the work to (a rejected result: its own step, where the run went back). */
function handedTo(result: RecentResult): string | undefined {
  if (result.confirmation?.state === 'rejected') {
    return result.step.id;
  }

  return result.target.kind === 'step' ? result.target.step.id : undefined;
}

/** The title of the step a result handed the work to (where the changes are to be made). */
function stepOfResult(result: RecentResult): string {
  if (result.confirmation?.state !== 'rejected' && result.target.kind === 'step') {
    return result.target.step.title || result.target.step.id;
  }

  return result.step.title || result.step.id;
}

/**
 * A continuation's label: Runtime's `changesRequested` is authoritative for whether changes were
 * requested; `recentResults` only supplies optional supporting details (`result` for View feedback
 * and the target step title) when the newest result matches the ready step.
 */
function labelOf(
  taskId: string,
  stepId: string,
  recent: readonly RecentResult[],
  changesRequested?: boolean,
): NextLabel {
  const newest = newestResultOf(taskId, recent);
  const matchingNewest = newest && handedTo(newest) === stepId ? newest : undefined;
  if (changesRequested) {
    return matchingNewest
      ? { kind: 'changes-requested', result: matchingNewest }
      : { kind: 'changes-requested' };
  }

  if (!matchingNewest) {
    return { kind: 'next-step' };
  }

  return matchingNewest.target.kind === 'step'
    ? {
        kind: 'continuation',
        step: matchingNewest.target.step.title || matchingNewest.target.step.id,
      }
    : { kind: 'next-step' };
}

/** Eligible Tasks that Next does not list. */
export interface NextApart {
  /** Their one row stands elsewhere: they are being worked on, or an item in Needs you names them. */
  readonly shownElsewhere?: ReadonlySet<string>;
  /** Automation leaves them to the owner. */
  readonly needsOwner?: ReadonlySet<string>;
}

/**
 * Next, composed from the Tasks list read (the Tasks page's rows in its order): a Task is eligible
 * when its next step can start (`facts.startable`) and its pinned workflow did not change. A ready
 * step of a started Task is a continuation, a Task not started a fresh start; continuations come
 * first, each kind in the list's order.
 */
export function nextWorkOf(
  list: TaskListResponse | undefined,
  recent: readonly RecentResult[],
  stepTitleOf: (typeId: string, stepId: string) => string | undefined = () => undefined,
  { shownElsewhere, needsOwner }: NextApart = {},
): NextWork {
  const continuations: NextRow[] = [];
  const fresh: NextRow[] = [];
  for (const group of list?.groups ?? []) {
    for (const task of group.tasks) {
      if (
        !('facts' in task) ||
        !task.facts.startable ||
        task.facts.definitionChanged ||
        shownElsewhere?.has(task.id)
      ) {
        continue;
      }

      const { position } = task.facts;
      const nextExecution = task.nextExecution;
      const humanOnly =
        nextExecution !== undefined
          ? !nextExecution.agent ||
            (nextExecution.agent.kind === 'unavailable' &&
              nextExecution.agent.reason === 'not-an-executor')
          : task.facts.attention?.reason === 'human-step';
      if (position.state === 'ready') {
        const label = labelOf(task.id, position.step, recent, task.changesRequested);
        const stepTitle =
          nextExecution?.step.title ??
          (label.kind === 'changes-requested' && label.result
            ? stepOfResult(label.result)
            : (stepTitleOf(task.type.id, position.step) ?? position.step));
        continuations.push({
          taskId: task.id,
          title: task.title,
          typeTitle: task.type.title,
          stepId: position.step,
          stepTitle,
          label,
          humanOnly,
          ...(nextExecution ? { nextExecution } : {}),
        });
      } else if (position.state === 'not-started') {
        fresh.push({
          taskId: task.id,
          title: task.title,
          typeTitle: task.type.title,
          ...(nextExecution?.step.title ? { stepTitle: nextExecution.step.title } : {}),
          label: { kind: 'fresh' },
          humanOnly,
          ...(nextExecution ? { nextExecution } : {}),
        });
      }
    }
  }

  const startable = [...continuations, ...fresh];
  const isNext = ({ taskId }: NextRow) => needsOwner?.has(taskId) !== true;
  const eligible = startable.filter(isNext);
  const apart = startable.filter((row) => !isNext(row));

  return {
    rows: eligible.slice(0, NEXT_LIMIT),
    ...(apart.length > 0 ? { needsOwner: apart } : {}),
    count: eligible.length,
    continuations: continuations.filter(isNext).length,
  };
}

/** One row offered to the primary rule: its key and whether it has an available command now. */
export interface PrimaryCandidate {
  readonly key: string;
  readonly group: NowGroupId | 'blocker' | 'automation';
  readonly available: boolean;
  /**
   * It may lead while an agent's outcome is unknown: Check outcome of that agent's row, or the
   * Specification step's own block, which then holds the primary itself.
   */
  readonly whileUnknown?: boolean;
}

/**
 * The one primary (filled) command of a page, over its rows in NOW order: none while the page is
 * stale; while an agent's outcome is unknown the first Check outcome that can be pressed, as
 * everything else waits for it (owner, 2026-12-25); else the first Needs you row with an available command,
 * then the checkout blocker's Commit changes…, then the first In progress row with one, then what
 * automation needs to go on, then the first Next row with one. A candidate without an available command passes it on.
 */
export function primaryKeyOf(
  candidates: readonly PrimaryCandidate[],
  page: { readonly stale: boolean; readonly outcomeUnknown: boolean },
): string | undefined {
  if (page.stale) {
    return undefined;
  }

  if (page.outcomeUnknown) {
    return candidates.find(({ available, whileUnknown }) => available && whileUnknown)?.key;
  }

  const order: readonly PrimaryCandidate['group'][] = [
    'needs-you',
    'blocker',
    'in-progress',
    'automation',
    'next',
  ];
  for (const group of order) {
    const found = candidates.find((candidate) => candidate.group === group && candidate.available);
    if (found) {
      return found.key;
    }
  }

  return undefined;
}

/**
 * The digest of what makes NOW's Next and the Tasks section stale: each Task's group, status and
 * attention mark (the workspace `tasks.groups`), and each open attempt's state (`activeWorks`). The
 * Tasks list is read again whenever it changes.
 */
export function taskListDigestOf(input: {
  readonly groups: readonly {
    readonly id: string;
    readonly tasks: readonly {
      readonly id: string;
      readonly status: string;
      readonly attention?: unknown;
    }[];
  }[];
  readonly activeWorks: readonly Pick<ActiveWork, 'taskId' | 'state'>[];
}): string {
  return JSON.stringify([
    input.groups.flatMap((group) =>
      group.tasks.map((task) => [task.id, group.id, task.status, task.attention ? 1 : 0]),
    ),
    input.activeWorks.map((work) => [work.taskId, work.state]),
  ]);
}
