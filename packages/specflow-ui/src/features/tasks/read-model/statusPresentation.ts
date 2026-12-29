import type { ActiveWork, ActiveWorkState } from '@nevo/specflow-contracts/specs/workspace';
import { cn, type IconGlyph, type IconName, type StatusTone } from '@nevo/ui';
import type { TFunction } from 'i18next';
import type { SemanticSupporting } from '../../../shared/operational-list';
import { productIcons } from '../../../shared/product-icons';

/**
 * The presented status ids of a Task (the Runtime's `TaskStatusLine.id`), the keys of the one status
 * presentation model.
 */
export const TASK_STATUS_IDS = [
  'draft',
  'ready',
  'waiting',
  'in-progress',
  'on-hold',
  'blocked',
  'completed',
  'cancelled',
  'abandoned',
  'broken',
] as const;
export type TaskStatusId = (typeof TASK_STATUS_IDS)[number];

/**
 * How a Task status reads on every surface: one mark (an icon, or the `StatusIndicator` dot) and its
 * tone, plus the label's class. The label stays `content-secondary` except for danger (and the muted
 * Cancelled label); the colour of the other tones is carried by the mark alone. Requires attention is
 * not a status: it is the overlay of `taskAttentionOverlay`.
 */
export interface TaskStatePresentation {
  /** The status mark; absent with `indicator` (a dot) and for a status without a mark yet. */
  readonly icon?: IconName;
  /** The `StatusIndicator` dot's tone, for a status whose mark is a dot. */
  readonly indicator?: StatusTone;
  readonly tone: StatusTone;
  readonly iconClassName?: string;
  /** The label's own tone: only danger takes it (`SemanticSupporting.tone`). */
  readonly labelTone?: 'danger';
  readonly textClassName?: string;
  /** The standard spinning loader (static under `prefers-reduced-motion`). */
  readonly animate?: boolean;
}

/** The DS spinner's motion: it spins, except under `prefers-reduced-motion`. */
const SPINNING = 'animate-spin motion-reduce:animate-none';

const PRESENTATION: Record<TaskStatusId, TaskStatePresentation> = {
  draft: { icon: 'edit', tone: 'neutral' },
  // The next thing that can run: an info dot, the status itself (and its label) stays neutral.
  ready: { indicator: 'info', tone: 'neutral' },
  waiting: { icon: 'clock', tone: 'neutral' },
  'in-progress': {
    icon: 'loader',
    tone: 'info',
    iconClassName: `text-status-info ${SPINNING}`,
    animate: true,
  },
  // Not attention by itself: the Engine's attention item adds the overlay when it holds up work.
  'on-hold': { icon: 'circle-pause', tone: 'neutral' },
  // Cannot start: a neutral "not possible now" mark; the Engine's overlay says why.
  blocked: { icon: 'ban', tone: 'neutral' },
  completed: { icon: 'circle-check', tone: 'success', iconClassName: 'text-status-success' },
  cancelled: {
    icon: 'close',
    tone: 'neutral',
    iconClassName: 'text-content-muted',
    textClassName: 'text-content-muted',
  },
  // Its workflow ended without completing: closed like a cancelled Task, not a failure.
  abandoned: {
    icon: 'close',
    tone: 'neutral',
    iconClassName: 'text-content-muted',
    textClassName: 'text-content-muted',
  },
  broken: {
    icon: 'circle-alert',
    tone: 'danger',
    iconClassName: 'text-status-danger',
    labelTone: 'danger',
  },
};

/** A status the surface does not have: no mark, its slot kept so the label lines up. */
const UNMARKED: TaskStatePresentation = { tone: 'neutral' };

const isTaskStatusId = (value: string): value is TaskStatusId =>
  Object.prototype.hasOwnProperty.call(PRESENTATION, value);

/**
 * The presentation of a Task status by its presented id. The Runtime presents only the ids above
 * (`status-line.ts`); an unknown one is a contract drift, asserted in development builds (and
 * tests) rather than given a presentation of its own. A production build shows its label unmarked.
 */
export function getTaskStatePresentation(statusId: string): TaskStatePresentation {
  if (isTaskStatusId(statusId)) {
    return PRESENTATION[statusId];
  }

  if (import.meta.env.DEV) {
    throw new Error(`Unknown Task status id "${statusId}": add it to the status presentation.`);
  }

  return UNMARKED;
}

/**
 * A status line (`SemanticSupporting`, rendered by `SemanticSupportingLine`): the status mark with
 * its label `text`. A status without a mark (and a Task whose status the surface does not have)
 * keeps the mark's slot, so its label lines up with marked rows.
 */
export function taskStatusSupporting(
  statusId: string | undefined,
  text: string,
): SemanticSupporting {
  const presentation = statusId === undefined ? UNMARKED : getTaskStatePresentation(statusId);

  return {
    text,
    ...(presentation.labelTone ? { tone: presentation.labelTone } : {}),
    ...(presentation.icon ? { icon: presentation.icon } : {}),
    ...(presentation.indicator && !presentation.icon ? { indicator: presentation.indicator } : {}),
    ...(!presentation.icon && !presentation.indicator ? { reserveMark: true } : {}),
    ...(presentation.iconClassName ? { iconClassName: presentation.iconClassName } : {}),
    ...(presentation.textClassName ? { textClassName: presentation.textClassName } : {}),
  };
}

/** Shared status-tone text classes across NOW, Overview, Tasks, and Task Detail. */
export const taskToneText: Record<StatusTone, string> = {
  neutral: 'text-content-secondary',
  info: 'text-status-info',
  success: 'text-status-success',
  attention: 'text-status-attention',
  danger: 'text-content-error',
};

export interface TaskMark {
  readonly icon: IconGlyph;
  readonly className: string;
}

/** A spinning in-progress mark in the info tone, static under reduced motion. */
export const runningMark: TaskMark = {
  icon: 'loader',
  className: cn(taskToneText.info, SPINNING),
};

/** A started Task's next step is ready: the start mark of Next. */
export const readyToContinueMark: TaskMark = {
  icon: 'circle-play',
  className: taskToneText.info,
};

/** A Task whose latest result requested changes (fail or rejected). */
export const changesRequestedMark: TaskMark = {
  icon: 'undo',
  className: taskToneText.attention,
};

/**
 * The state an open attempt is shown in. A stopped agent that ended its Turn without a result waits
 * for the owner's answer in its Session, as one that asked: nothing went wrong. Without its Session
 * there is nowhere to answer.
 */
export const shownWorkState = (
  work: Pick<ActiveWork, 'state' | 'stop' | 'sessionId'>,
): ActiveWorkState =>
  work.state === 'stopped' && work.stop?.cause === 'no-result' && work.sessionId !== undefined
    ? 'waiting-for-owner'
    : work.state;

/**
 * Presentation of an open attempt (`ActiveWorkState`) shared across NOW (`TaskWorkRow`) and
 * Task lists (`TaskRow`).
 */
export const activeWorkLook: Record<
  ActiveWorkState,
  { readonly mark: TaskMark; readonly tone: keyof typeof taskToneText }
> = {
  working: { mark: runningMark, tone: 'info' },
  stopping: {
    mark: {
      icon: 'loader',
      className: cn(taskToneText.neutral, SPINNING),
    },
    tone: 'neutral',
  },
  'waiting-for-owner': {
    mark: { icon: productIcons.session.item, className: taskToneText.attention },
    tone: 'attention',
  },
  'awaiting-confirmation': {
    mark: { icon: productIcons.review, className: taskToneText.attention },
    tone: 'attention',
  },
  // It waits by itself: the Waiting clock, not the eye, which asks the owner to look.
  'answer-saved': {
    mark: { icon: 'clock', className: taskToneText.neutral },
    tone: 'neutral',
  },
  stopped: {
    mark: { icon: 'circle-pause', className: taskToneText.attention },
    tone: 'attention',
  },
  'outcome-unknown': {
    mark: { icon: 'circle-alert', className: taskToneText.attention },
    tone: 'attention',
  },
  'owner-working': {
    mark: { icon: productIcons.ownerWorking, className: taskToneText.info },
    tone: 'info',
  },
};

/** An open attempt as a Task's row reads it: its shown state, and the owner's answer to its result. */
export type ShownWork = Pick<ActiveWork, 'state' | 'answer'>;

/** The state of an open attempt in words; an answered result says which answer (ADR 0049). */
export const activeWorkText = (t: TFunction, { state, answer }: ShownWork): string =>
  answer
    ? answer.state === 'saved'
      ? t(`workflowExecution.answer.saved.${answer.decision}`)
      : t('workflowExecution.answer.again')
    : t(`workflowExecution.now.activeWorks.state.${state}`);

export interface InProgressWorkPresentation {
  readonly mark: TaskMark;
  readonly text: string;
  readonly tone?: string;
}

/**
 * Resolves the state presentation for an `in-progress` Task with overlapping signals:
 * 1. An open attempt (`activeWorks`) takes precedence (`working`, `stopped`, `outcome-unknown`, ...).
 * 2. Otherwise, when `runState === 'ready'`, `changesRequested` takes precedence over `readyToContinue`.
 */
export function resolveInProgressWorkState(
  input: {
    readonly statusId: string;
    readonly runState?: string;
    readonly changesRequested?: boolean;
    readonly work?: ShownWork | undefined;
  },
  t: TFunction,
): InProgressWorkPresentation | undefined {
  if (input.statusId !== 'in-progress') {
    return undefined;
  }

  if (input.work) {
    const look = activeWorkLook[input.work.state];

    return {
      mark: look.mark,
      text: activeWorkText(t, input.work),
      ...(look.tone === 'attention' || look.tone === 'danger'
        ? { tone: taskToneText[look.tone] }
        : {}),
    };
  }

  if (input.runState !== 'ready') {
    return undefined;
  }

  if (input.changesRequested) {
    return {
      mark: changesRequestedMark,
      text: t('workflowExecution.nowGrammar.changesRequested'),
      tone: taskToneText.attention,
    };
  }

  return {
    mark: readyToContinueMark,
    text: t('taskOverview.row.readyToContinue'),
  };
}
