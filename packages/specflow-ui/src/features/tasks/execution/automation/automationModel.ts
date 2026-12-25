import {
  AUTOMATION_CAUSES,
  type Automation,
  type AutomationStanding,
  type AutomationTaskOption,
} from '@nevo/specflow-contracts/automation';
import {
  attentionPlacementOf,
  type ActiveWork,
  type ActiveWorkState,
} from '@nevo/specflow-contracts/specs/workspace';
import type { AttentionItem } from '../../../specs/read-model';

/** Paused with its choice kept as it is; a return of the Specification asks to check it. */
export const pausedByOwner = ({ state, pausedBy }: Automation): boolean =>
  state === 'paused' && pausedBy !== 'specification-returned';

/** Every chosen Task was completed. An empty choice says that the message was removed. */
export const hasFinished = ({ state, standing, progress }: Automation): boolean =>
  state === 'off' &&
  standing?.kind === 'finished' &&
  progress.total > 0 &&
  progress.completed === progress.total;

/**
 * The answer to a change still holds what the last look found: a missing Task that was just chosen is
 * not missing any more.
 */
export function withoutChosenMissing(automation: Automation): Automation {
  const missing = automation.missing.filter((taskId) => !automation.tasks.includes(taskId));
  if (missing.length === automation.missing.length) {
    return automation;
  }

  return { ...automation, missing };
}

/** It was switched on, or its choice changed, and the Runtime has not looked since. */
export const awaitsLookOf = ({ state, standing }: Automation): boolean =>
  state === 'on' && standing === undefined;

/** The oldest decision request that is still open, if any: some steps may wait for it. */
export const openRequestOf = (
  attention: readonly Pick<AttentionItem, 'code' | 'notes'>[],
): { readonly noteId: string; readonly title: string } | undefined =>
  attention.find(({ code }) => code === 'decision-required')?.notes?.[0];

const KNOWN_CAUSES: ReadonlySet<string> = new Set(AUTOMATION_CAUSES);

/** A stop without a cause this client knows, for example of a newer Runtime. */
export const stoppedForUnknownCause = ({ kind, cause }: AutomationStanding): boolean =>
  kind === 'stopped' && (cause === undefined || !KNOWN_CAUSES.has(cause));

/**
 * Stops no Task shows and that the owner can get past by starting a Task themselves, with another agent
 * or their own rights: the Runtime takes such a start while automation is on. The others either pass
 * (`look-failed`) or refuse a start by hand too, until what they name is repaired (uncommitted changes).
 */
const OWNER_MAY_START: ReadonlySet<string | undefined> = new Set([
  'agent-unavailable',
  'provider-limit',
  // An agent of another Specification: nothing here leads to it.
  'agent-outcome-unknown',
  'not-allowed',
  'start-refused',
]);

const leavesStartsToOwner = (standing: AutomationStanding): boolean =>
  stoppedForUnknownCause(standing) ||
  (standing.kind === 'stopped' &&
    standing.source === undefined &&
    OWNER_MAY_START.has(standing.cause));

/**
 * The Tasks automation starts itself, whose start buttons give way: while it runs every chosen one,
 * also just started or between two steps, except those it leaves to the owner. Until its first look
 * after a change it has left none. While it stands it is those the look found: a Task that waits for the
 * decision on another one is not among them.
 */
export function startsItselfOf(automation: Automation | undefined): ReadonlySet<string> {
  if (
    automation?.state !== 'on' ||
    (automation.standing && leavesStartsToOwner(automation.standing))
  ) {
    return new Set();
  }

  const { standing } = automation;
  if (standing && standing.kind !== 'running' && standing.cause !== 'look-failed') {
    return new Set(automation.queued);
  }

  const left = new Set(
    awaitsLookOf(automation) ? [] : automation.needsYou.map(({ taskId }) => taskId),
  );

  return new Set(automation.tasks.filter((taskId) => !left.has(taskId)));
}

/**
 * The Tasks automation leaves to the owner and that nothing else in Needs you shows, such as one that
 * was returned by hand or whose agent has to be chosen. A decision request has its own row.
 */
export function needsOwnerOf(
  attention: readonly Pick<AttentionItem, 'code' | 'targetId'>[],
  automation: Automation | undefined,
): ReadonlySet<string> {
  if (automation?.state !== 'on' || awaitsLookOf(automation)) {
    return new Set();
  }

  const shown = new Set(
    attention.flatMap((item) =>
      item.targetId !== undefined && attentionPlacementOf(item) === 'needs-you'
        ? [item.targetId]
        : [],
    ),
  );

  return new Set(
    automation.needsYou.flatMap(({ taskId, cause }) =>
      cause === 'decision-request' || shown.has(taskId) ? [] : [taskId],
    ),
  );
}

/**
 * The Tasks whose row in Needs you is their only one: their work was sent back too often, or
 * automation leaves them to the owner because their findings repeat. Next does not list them.
 */
export function leftToOwnerOf(
  attention: readonly Pick<AttentionItem, 'code' | 'targetId' | 'findingSignals'>[],
  automation: Automation | undefined,
): ReadonlySet<string> {
  const held = new Set(
    automation?.state === 'on'
      ? automation.needsYou.flatMap(({ taskId, cause }) =>
          cause === 'findings-repeat' ? [taskId] : [],
        )
      : [],
  );

  return new Set(
    attention.flatMap(({ code, targetId, findingSignals = [] }) =>
      code === 'findings-repeat' &&
      targetId !== undefined &&
      (held.has(targetId) || findingSignals.some(({ kind }) => kind === 'returned-repeatedly'))
        ? [targetId]
        : [],
    ),
  );
}

/** The Tasks whose next start automation leaves to the owner. */
export const ownStartsOf = (automation: Automation | undefined): ReadonlySet<string> =>
  new Set(
    automation?.state === 'on'
      ? automation.needsYou.flatMap(({ taskId, cause }) =>
          cause === 'owner-action' ? [taskId] : [],
        )
      : [],
  );

/** How many chosen Tasks need one of the missing ones, also indirectly. */
export function needingMissing(
  { tasks, missing }: Automation,
  options: readonly AutomationTaskOption[],
): number {
  const waitsFor = new Map(options.map((task) => [task.taskId, task.waitsFor]));
  const needs = (taskId: string, seen: Set<string>): boolean =>
    (waitsFor.get(taskId) ?? []).some((id) => {
      if (missing.includes(id)) {
        return true;
      }

      if (seen.has(id)) {
        return false;
      }

      seen.add(id);

      return needs(id, seen);
    });

  return tasks.filter((taskId) => needs(taskId, new Set())).length;
}

/** The panel's lists: what can be chosen, and what cannot yet, with the reason. */
export interface AutomationChoices {
  readonly open: readonly AutomationTaskOption[];
  readonly notYet: readonly AutomationTaskOption[];
}

/** A chosen Task that cannot be chosen any more stays in the list, so it can be left out. */
export function choicesOf(
  options: readonly AutomationTaskOption[],
  chosen: readonly string[],
): AutomationChoices {
  const listed = options.filter(({ unavailable }) => unavailable !== 'closed');
  const isOpen = ({ taskId, unavailable }: AutomationTaskOption) =>
    unavailable === undefined || chosen.includes(taskId);

  return { open: listed.filter(isOpen), notYet: listed.filter((task) => !isOpen(task)) };
}

/** How often the work may be sent back, when it is the same for every Task that can be chosen. */
export function sharedReturnLimit(tasks: readonly AutomationTaskOption[]): number | undefined {
  const [first, ...others] = new Set(tasks.map(({ returnsToOwner }) => returnsToOwner));

  return others.length === 0 ? first : undefined;
}

/**
 * The choice being edited in the panel. The owner's own changes are kept apart from the saved choice
 * they were made on, so they can be made again on one that somebody else saved meanwhile.
 */
export interface ChoiceEdit {
  readonly base: readonly string[];
  readonly added: readonly string[];
  readonly removed: readonly string[];
}

export const chosenIn = ({ base, added, removed }: ChoiceEdit): ReadonlySet<string> =>
  new Set([...base, ...added].filter((taskId) => !removed.includes(taskId)));

/** Ticks or unticks Tasks. Undoing an own change leaves none. */
export function withTicks(
  { base, added, removed }: ChoiceEdit,
  taskIds: readonly string[],
  on: boolean,
): ChoiceEdit {
  const inBase = new Set(base);
  const others = (list: readonly string[]) => list.filter((taskId) => !taskIds.includes(taskId));
  const own = taskIds.filter((taskId) => inBase.has(taskId) !== on);

  return {
    base,
    added: [...others(added), ...(on ? own : [])],
    removed: [...others(removed), ...(on ? [] : own)],
  };
}

/**
 * The whole choice a save sends, in the order of the list. A change of a running choice keeps its
 * completed Tasks, so its progress goes on; a new start leaves them out.
 */
export function choiceToSave(
  automation: Automation,
  options: readonly AutomationTaskOption[],
  chosen: ReadonlySet<string>,
): string[] {
  const closed =
    automation.state === 'off'
      ? []
      : automation.tasks.filter(
          (taskId) =>
            options.find((task) => task.taskId === taskId)?.unavailable === 'closed' &&
            !chosen.has(taskId),
        );

  return [...closed, ...options.flatMap(({ taskId }) => (chosen.has(taskId) ? [taskId] : []))];
}

/** The states of an open attempt in which its agent is not done with the step. */
const AGENT_WORKS: ReadonlySet<ActiveWorkState> = new Set([
  'working',
  'stopping',
  'waiting-for-owner',
]);

export const agentWorksOn = ({ state }: Pick<ActiveWork, 'state'>): boolean =>
  AGENT_WORKS.has(state);
