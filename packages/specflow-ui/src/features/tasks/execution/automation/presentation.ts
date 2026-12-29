import type { TFunction } from 'i18next';
import type { Automation, AutomationTaskOption } from '@nevo/specflow-contracts/automation';
import { productIcons } from '../../../../shared/product-icons';
import type { RowCommand } from '../now/TaskWorkRow';
import { hasFinished, needingMissing, stoppedForUnknownCause } from './automationModel';

/**
 * How the row looks and what the Tasks page's button says. `waits`: for the owner; `pending`: for
 * something else.
 */
export type AutomationLook =
  | 'on'
  | 'waits'
  | 'pending'
  | 'stopped'
  | 'pausing'
  | 'paused'
  | 'finished'
  | 'cannot-go-on'
  | 'unreadable';

/** What the page around the row knows. */
export interface AutomationSituation {
  readonly automation: Automation;
  /** Read only for the states that name Tasks outside the choice. */
  readonly options?: readonly AutomationTaskOption[] | undefined;
  /** An agent works on one of the chosen Tasks. */
  readonly agentWorks: boolean;
  /** A decision request is open: it may hold the next steps. */
  readonly requestOpen: boolean;
  /** The Specification waits for its Tasks again; else the step it stands at. */
  readonly waiting: boolean;
  readonly step?: string | undefined;
  /** The one thing it waits for is a start that automation leaves to the owner, in a row of the page. */
  readonly ownStart?: boolean;
  /** An unfinished Git operation holds every start; the page around the row names it. */
  readonly startsHeld?: boolean;
}

export interface AutomationRowView {
  readonly look: AutomationLook;
  readonly title: string;
  readonly facts: readonly string[];
}

type Title =
  | 'on'
  | 'answer'
  | 'decision'
  | 'you'
  | 'waits'
  | 'limit'
  | 'unavailable'
  | 'unreadable'
  | 'stopped'
  | 'pausing'
  | 'pausedByOwner'
  | 'paused'
  | 'finished'
  | 'cannotGoOn'
  | 'settingsUnreadable';

/**
 * Causes that pass without the owner say "on". The others name who or what automation waits for;
 * a cause outside this list, also one of a newer Runtime, reads as waiting or stopped.
 */
const CAUSE_TITLES: Readonly<Record<string, Title>> = {
  'agent-asks': 'answer',
  'decision-request': 'decision',
  'awaiting-confirmation': 'decision',
  'held-suspension': 'decision',
  'tasks-need-you': 'you',
  'decision-not-carried-out': 'you',
  'agent-outcome-unknown': 'you',
  'look-failed': 'unreadable',
  'provider-limit': 'limit',
  'agent-unavailable': 'unavailable',
  'attempt-commit-pending': 'on',
  'answer-saved': 'on',
  'checkout-busy': 'on',
  'agent-limit': 'on',
  'provider-checking': 'on',
  'context-awaited': 'on',
  'git-operation-in-progress': 'waits',
};

/** Causes with a sentence of their own; the row of the Task or the title says the others. */
const CAUSE_FACTS = [
  'agent-asks',
  'decision-request',
  'decision-not-carried-out',
  'awaiting-confirmation',
  'answer-saved',
  'held-suspension',
  'attempt-commit-pending',
  'checkout-busy',
  'agent-limit',
  'provider-checking',
  'context-awaited',
  'agent-stopped',
  'agent-interrupted',
  'agent-no-result',
  'agent-failed',
  'attempt-commit-failed',
  'notes-unreadable',
  'uncommitted-changes',
  'not-allowed',
  'start-refused',
  'look-failed',
  'agent-unavailable',
] as const;
type CauseFact = (typeof CAUSE_FACTS)[number];
const hasFact = (cause: string): cause is CauseFact =>
  (CAUSE_FACTS as readonly string[]).includes(cause);

/** What the Runtime checks again every few minutes: asking it to is not what to do next. */
const CHECKED_ITSELF: ReadonlySet<string | undefined> = new Set([
  'agent-unavailable',
  'provider-limit',
]);

/** The state in words; undefined when automation is off and has nothing to say. */
export function automationRowView(
  t: TFunction,
  {
    automation,
    options,
    agentWorks,
    requestOpen,
    waiting,
    step,
    ownStart = false,
  }: AutomationSituation,
): AutomationRowView | undefined {
  const { state, pausedBy, standing, progress, needsYou, missing } = automation;
  const done = t('automation.progress', { completed: progress.completed, count: progress.total });
  const row = (
    look: AutomationLook,
    title: Title,
    ...facts: readonly (string | undefined)[]
  ): AutomationRowView => ({
    look,
    title: t(`automation.title.${title}`),
    facts: facts.filter((fact) => fact !== undefined),
  });

  if (state === 'off') {
    const left = options?.filter(({ unavailable }) => unavailable !== 'closed').length ?? 0;

    return hasFinished(automation)
      ? row(
          'finished',
          'finished',
          done,
          left > 0 ? t('automation.othersLeft', { count: left }) : undefined,
        )
      : undefined;
  }

  // Neither on nor switched off by anybody: what the owner chose is not known.
  if (state === 'unreadable') {
    return row(
      'unreadable',
      'settingsUnreadable',
      automation.unreadable === 'read-failed'
        ? t('automation.cause.look-failed')
        : waiting && automation.capabilities.manage
          ? t('automation.fact.chooseAgain')
          : undefined,
    );
  }

  if (state === 'paused') {
    if (pausedBy !== 'specification-returned') {
      // A start under way when it was paused can still end in a working agent.
      if (automation.starting) {
        return row('pausing', 'pausing', done, t('automation.fact.pausing'));
      }

      return row(
        'paused',
        'pausedByOwner',
        done,
        t(agentWorks ? 'automation.fact.pausedWorking' : 'automation.fact.pausedIdle'),
      );
    }

    // The earlier choice may not hold any more: no count of it.
    return row(
      'paused',
      'paused',
      waiting
        ? t('automation.fact.tasksReadyAgain')
        : step
          ? t('automation.fact.returned', { step })
          : t('automation.fact.returnedUnnamed'),
    );
  }

  // Without a standing it was just switched on, and the first look comes.
  switch (standing?.kind) {
    case 'cannot-go-on': {
      const needing = options ? needingMissing(automation, options) : 0;
      const [only, ...others] = missing;
      const named = options?.find(({ taskId }) => taskId === only)?.title ?? only;

      return row(
        'cannot-go-on',
        'cannotGoOn',
        needing === 0 || only === undefined
          ? undefined
          : others.length === 0
            ? t('automation.fact.missingOne', { count: needing, task: named })
            : t('automation.fact.missingSeveral', { count: needing, missing: missing.length }),
      );
    }

    case 'waiting':
    case 'stopped': {
      const cause: string | undefined = standing.cause;
      const title =
        (cause === undefined ? undefined : CAUSE_TITLES[cause]) ??
        (standing.kind === 'stopped' ? 'stopped' : 'waits');

      return row(
        title === 'on'
          ? 'on'
          : title === 'unreadable' || title === 'waits'
            ? 'pending'
            : // What names the owner looks the same whether the Runtime waits or has stopped.
              standing.kind === 'stopped' && title !== 'you'
              ? 'stopped'
              : 'waits',
        title,
        // The title says that it waits for the owner, and the agent's own row what to do.
        cause === 'agent-outcome-unknown'
          ? t('automation.progressShort', {
              completed: progress.completed,
              count: progress.total,
            })
          : done,
        cause === 'tasks-need-you'
          ? ownStart
            ? t('automation.fact.yourStart')
            : t('automation.fact.tasksNeedYou', { count: needsYou.length })
          : cause &&
              hasFact(cause) &&
              // The Turn of an open attempt is not started again by itself.
              !(cause === 'agent-unavailable' && standing.source !== undefined)
            ? t(`automation.cause.${cause}`)
            : stoppedForUnknownCause(standing)
              ? t('automation.fact.unknownCause')
              : undefined,
      );
    }

    default:
      return row(
        'on',
        'on',
        done,
        requestOpen
          ? agentWorks
            ? t('automation.fact.mayWaitForDecision')
            : undefined
          : needsYou.length > 0
            ? t('automation.fact.othersGoOn', { count: needsYou.length })
            : undefined,
      );
  }
}

export interface AutomationActions {
  readonly pause: () => void;
  /** Continue; while it is on it makes automation look again (Check now). */
  readonly resume: () => void;
  readonly off: () => void;
  /** Removes the message that it finished or that its settings could not be read. */
  readonly dismiss: () => void;
  readonly add: (taskId: string) => void;
  /** Opens the panel; with `missing` those Tasks are ticked. */
  readonly choose: (missing?: readonly string[]) => void;
  readonly openTask: (taskId: string) => void;
  /** The changes made; absent without Git. */
  readonly reviewChanges?: (() => void) | undefined;
}

export interface AutomationRowCommands {
  readonly commands: readonly RowCommand[];
  /** The row's first button is what the owner does next, so it may be the page's primary. */
  readonly leads: boolean;
}

/** What the Runtime refuses while a Git operation holds the starts: to switch on, or another choice. */
const REFUSED_WHILE_HELD: ReadonlySet<string> = new Set(['resume', 'check', 'add', 'dismiss']);

/** What someone who may change automation can do in its row. */
export function automationRowCommands(
  t: TFunction,
  situation: AutomationSituation,
  actions: AutomationActions,
  busy: boolean,
): AutomationRowCommands {
  const { commands, leads } = commandsOf(t, situation, actions, busy);

  return situation.startsHeld
    ? {
        commands: commands.filter(({ id }) => !REFUSED_WHILE_HELD.has(id)),
        // Finishing the operation is next.
        leads: false,
      }
    : { commands, leads };
}

function commandsOf(
  t: TFunction,
  { automation, options, waiting }: AutomationSituation,
  actions: AutomationActions,
  busy: boolean,
): AutomationRowCommands {
  const { state, pausedBy, standing, missing } = automation;
  const command = (
    id:
      'pause' | 'resume' | 'check' | 'change' | 'off' | 'dismiss' | 'add' | 'choose' | 'chooseMore',
    onPress: () => void,
    more: Partial<RowCommand> = {},
  ): RowCommand => ({
    id,
    label: t(`automation.action.${id}`),
    onPress,
    act: true,
    disabled: busy,
    ...more,
  });
  const change = command('change', () => actions.choose(), { inMenu: true });
  const off = command('off', actions.off, { inMenu: true });
  // Always in view while it is on: also what waits or stopped may go on by itself.
  const pause = command('pause', actions.pause);
  const resume = command('resume', actions.resume);
  const check = command('check', actions.resume);

  if (state === 'off') {
    const more = options?.some(({ unavailable }) => unavailable !== 'closed') === true;

    return {
      // It finished: nothing has to be done.
      leads: false,
      commands: [
        ...(actions.reviewChanges
          ? [
              {
                id: 'changes',
                label: t('automation.action.changes'),
                icon: productIcons.changes,
                onPress: actions.reviewChanges,
                act: false,
              },
            ]
          : []),
        ...(more ? [command('chooseMore', () => actions.choose())] : []),
        command('dismiss', actions.dismiss, { inMenu: true }),
      ],
    };
  }

  if (state === 'unreadable') {
    // A file that cannot be read now may be good: the Runtime lets nobody replace it.
    return automation.unreadable === 'read-failed'
      ? { leads: false, commands: [] }
      : {
          leads: waiting,
          commands: [
            ...(waiting ? [command('choose', () => actions.choose())] : []),
            command('dismiss', actions.dismiss, { inMenu: true }),
          ],
        };
  }

  if (state === 'paused') {
    return pausedBy === 'specification-returned'
      ? {
          leads: waiting,
          commands: [...(waiting ? [command('choose', () => actions.choose())] : []), off],
        }
      : // Continue is there while a start is still being ended, but it is not what to do next.
        { leads: !automation.starting, commands: [resume, change, off] };
  }

  if (standing?.kind === 'cannot-go-on') {
    const [only, ...others] = missing;
    const option = options?.find(({ taskId }) => taskId === only);
    if (only === undefined || others.length > 0 || !option) {
      return {
        leads: true,
        commands: [command('choose', () => actions.choose(missing)), pause, off],
      };
    }

    return {
      leads: true,
      commands: [
        option.unavailable
          ? {
              id: 'open',
              label: t('automation.action.openTask'),
              onPress: () => actions.openTask(only),
              act: false,
            }
          : command('add', () => actions.add(only)),
        pause,
        change,
        off,
      ],
    };
  }

  // The Runtime looks again by itself: Check now only makes it do so now.
  if (standing?.cause === 'look-failed') {
    return { leads: false, commands: [pause, { ...check, inMenu: true }, change, off] };
  }

  // Nothing is open that the owner could repair at a Task: automation has to look again.
  if (
    standing?.kind === 'stopped' &&
    (standing.source === undefined || stoppedForUnknownCause(standing))
  ) {
    return {
      leads: !CHECKED_ITSELF.has(standing.cause),
      commands: [check, pause, change, off],
    };
  }

  return { leads: false, commands: [pause, change, off] };
}
