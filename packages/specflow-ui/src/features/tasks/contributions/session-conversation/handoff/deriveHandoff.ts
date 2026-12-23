import type { TFunction } from 'i18next';
import type { SessionStepAttempt } from '@nevo/specflow-contracts/sessions';
import type { WorkflowHistory } from '@nevo/specflow-contracts/workflow';
import type { HandoffMark } from '../../../execution/progress/handoffMarks';
import {
  actorLabel,
  returnsWork,
  personLabel,
  type AgentTitles,
  type Viewer,
} from '../../../execution/presentation';

type HistoryItem = WorkflowHistory['items'][number];
type AttemptItem = Extract<HistoryItem, { kind: 'attempt' }>;

/** What the record knows of its subject's history: read, failed to read, or not read (archived). */
export type HandoffHistory =
  | { readonly state: 'read'; readonly history: WorkflowHistory }
  | { readonly state: 'failed' }
  | { readonly state: 'archived' };

export interface HandoffInput {
  /** The Session's ended attempt the record is about. */
  readonly attempt: Pick<SessionStepAttempt, 'stepId' | 'stepTitle' | 'attempt'>;
  /** The Session the record is shown in. */
  readonly sessionId: string;
  /** The attempt's Task; absent for a Specification's attempt. */
  readonly taskId: string | undefined;
  readonly history: HandoffHistory;
  /** Who reads it ("you") and the agents' names, as Now names them. */
  readonly viewer?: Viewer;
  readonly titles?: AgentTitles;
}

/** Where a row leads; the view turns it into navigation. */
export type HandoffRoute =
  { readonly kind: 'session'; readonly sessionId: string } | { readonly kind: 'specification' };

/** Row 3, what's next: who took the work, or where the way on is. */
export interface HandoffNext {
  readonly icon: 'session' | 'person' | 'return' | 'specification';
  /** The row starts with "Handed off to": the label is the step the work was handed to. */
  readonly handedOff: boolean;
  readonly label: string;
  /** The executor ("Claude · Opus 5.5", "In this session", a person), never a role (O9). */
  readonly secondary?: string;
  /** Absent: the row only names who took the work (no chevron). */
  readonly open?: HandoffRoute;
}

/**
 * What the hand-off record says, row by row (workflow-execution.md, "The hand-off
 * record"); a row with nothing to say is absent. Row 1 is "<step> · <result>" with its mark, an
 * optional secondary line saying where the work went (only when row 3 does not name it) and the ⋯
 * routes; row 2 the commit; row 3 what's next.
 */
export interface HandoffModel {
  readonly mark: HandoffMark;
  readonly step: string;
  /** The result as the definition names it, or the attempt's state ("Attempt 2 ended"). */
  readonly result: string;
  readonly secondary?: string;
  /** Only a committed attempt with a sha; `note` for its variants. */
  readonly commit?: {
    readonly sha: string;
    readonly note?: string;
    readonly attention?: boolean;
  };
  readonly next?: HandoffNext;
  /** The ⋯ menu: Open the Specification, Open the Task (a Task's attempt). */
  readonly menu: readonly ('specification' | 'task')[];
}

/** The subject's record right after `sequence` in its history, `undefined` while there is none. */
function successorOf(items: readonly HistoryItem[], sequence: number): HistoryItem | undefined {
  return items.reduce<HistoryItem | undefined>(
    (found, item) =>
      item.sequence > sequence && (found === undefined || item.sequence < found.sequence)
        ? item
        : found,
    undefined,
  );
}

/** Row 2: only a committed attempt with a sha; its variants say whose or how complete. */
function commitOf(t: TFunction, item: AttemptItem): HandoffModel['commit'] {
  const commit = item.agent?.work.commit;
  if (commit?.state !== 'committed' || !commit.sha) {
    return undefined;
  }

  const unfinished = commit.suspended ?? commit.interrupted;
  if (unfinished) {
    return unfinished.work === 'commit'
      ? {
          sha: commit.sha,
          note: t('workflowExecution.sessionNotice.history.commitWorkInProgress'),
          attention: true,
        }
      : { sha: commit.sha, note: t('workflowExecution.sessionNotice.history.commitRecordsOnly') };
  }

  return commit.by === 'owner'
    ? { sha: commit.sha, note: t('workflowExecution.attemptHistory.committedByOwner') }
    : { sha: commit.sha };
}

/**
 * Row 2 of `step`#`attempt` in a subject's history, as the record shows it: only a committed
 * attempt with a sha (the step notice's commit row reads the same).
 */
export function attemptCommitIn(
  t: TFunction,
  history: WorkflowHistory | undefined,
  step: string,
  attempt: number,
): HandoffModel['commit'] {
  const item = history?.items.find(
    (candidate): candidate is AttemptItem =>
      candidate.kind === 'attempt' && candidate.step === step && candidate.attempt === attempt,
  );

  return item ? commitOf(t, item) : undefined;
}

/**
 * The hand-off record of one ended attempt of the Session, from its subject's workflow history only
 * (never where the workflow is now), so it reads the same however far the workflow moved since.
 * The next step is named once: row 3 when it names who took the work, else row 1's secondary line.
 */
export function deriveHandoff(t: TFunction, input: HandoffInput): HandoffModel {
  const { attempt, sessionId, taskId } = input;
  const step = attempt.stepTitle;
  const menu: HandoffModel['menu'] =
    taskId === undefined ? ['specification'] : ['specification', 'task'];
  const ended = t('workflowExecution.sessionNotice.history.ended', { attempt: attempt.attempt });
  const items = input.history.state === 'read' ? input.history.history.items : [];
  const item = items.find(
    (candidate): candidate is AttemptItem =>
      candidate.kind === 'attempt' &&
      candidate.step === attempt.stepId &&
      candidate.attempt === attempt.attempt,
  );

  // 17, 18: the history was not read (archived), could not be read, or does not have the attempt,
  // which may only be older than the records a long history returns.
  if (!item) {
    const older =
      input.history.state === 'read' &&
      input.history.history.truncated === true &&
      !items.some(
        (candidate) =>
          candidate.kind === 'attempt' &&
          candidate.step === attempt.stepId &&
          candidate.attempt < attempt.attempt,
      );

    return {
      mark: 'ended',
      step,
      result: ended,
      secondary:
        input.history.state === 'archived'
          ? t('workflowExecution.sessionNotice.history.archived')
          : input.history.state === 'failed'
            ? t('workflowExecution.sessionNotice.history.historyUnread')
            : older
              ? t('workflowExecution.sessionNotice.history.olderThanHistory')
              : t('workflowExecution.sessionNotice.history.notInHistory'),
      menu,
    };
  }

  const commit = commitOf(t, item);
  const withCommit = commit ? { commit } : {};
  /** "Returned to Implementation": the step as the history names it. */
  const returnedTo = (to: string) => {
    const record = items.find((candidate) => candidate.kind === 'attempt' && candidate.step === to);

    return t('workflowExecution.attemptHistory.outcome.returned', {
      step: record?.kind === 'attempt' ? record.stepTitle : to,
    });
  };

  const { outcome, transitionTarget: target } = item;

  // 7: the owner returned the work during the attempt.
  if (outcome?.kind === 'returned') {
    return {
      mark: 'blocking',
      step,
      result: ended,
      secondary: returnedTo(outcome.to),
      ...withCommit,
      menu,
    };
  }

  if (outcome?.kind !== 'transition') {
    // 13: not over. The attempt goes on in another Session: never said as ended.
    const own = item.actor?.class === 'agent' ? item.actor.details.sessionId : undefined;
    if (outcome === undefined && own !== undefined && own !== sessionId) {
      return {
        mark: 'continues',
        step,
        // Row 3 says where it goes on, once.
        result: t('workflowExecution.sessionNotice.history.attempt', { attempt: attempt.attempt }),
        next: {
          icon: 'session',
          handedOff: false,
          label: t('workflowExecution.sessionNotice.history.goesOnElsewhere'),
          ...(item.actor
            ? { secondary: actorLabel(t, item.actor, input.viewer, input.titles) }
            : {}),
          open: { kind: 'session', sessionId: own },
        },
        menu,
      };
    }

    // 14: ended without a result; a suspended (#328) or interrupted (ADR 0036) attempt's
    // work-in-progress commit is row 2. The two are different facts, said apart.
    const work = item.agent?.work.commit;

    return {
      mark: 'ended',
      step,
      result: ended,
      secondary: work?.suspended
        ? t('workflowExecution.sessionNotice.history.suspended')
        : work?.interrupted || outcome?.kind === 'interrupted'
          ? t('workflowExecution.sessionNotice.history.interrupted')
          : t('workflowExecution.sessionNotice.history.noResult'),
      ...withCommit,
      menu,
    };
  }

  // The definition's label when it has one (labels are optional), else the transition's id.
  const result = item.transitionLabel ?? outcome.transition;

  // 10: rejected; row 1 says what holds now, the rejected result is the secondary line.
  if (item.confirmation?.state === 'rejected') {
    return {
      mark: 'blocking',
      step,
      result: t('workflowExecution.attemptHistory.outcome.rejected'),
      secondary: t('workflowExecution.sessionNotice.history.proposed', { result }),
      ...withCommit,
      menu,
    };
  }

  // 9: a performed transition always has its target in the history, which the Engine records only
  // once the result is taken: without one, the result still waits for the owner's confirmation. It
  // is proposed, never accepted-looking.
  if (!target) {
    return {
      mark: 'waiting',
      step,
      result: t('workflowExecution.sessionNotice.history.proposed', { result }),
      secondary: t('workflowExecution.attemptHistory.outcome.awaitingConfirmation'),
      ...withCommit,
      menu,
    };
  }

  const mark: HandoffMark = returnsWork(item.transitionVerdict) ? 'blocking' : 'done';

  // 11, 12: the workflow completed or was abandoned; the Specification is the way on (row 3).
  if (target.kind === 'terminal') {
    const completed = target.outcome === 'completed';

    return {
      mark: completed ? mark : 'ended',
      step,
      result,
      secondary:
        taskId !== undefined
          ? t(
              `workflowExecution.sessionNotice.next.${completed ? 'completedTask' : 'abandonedTask'}`,
            )
          : t(
              `workflowExecution.sessionNotice.next.${completed ? 'completedSpecification' : 'abandonedSpecification'}`,
            ),
      ...withCommit,
      next: {
        icon: 'specification',
        handedOff: false,
        label: t('workflowExecution.sessionNotice.history.specification'),
        open: { kind: 'specification' },
      },
      // The Specification is row 3; the Task stays in ⋯ (a Task's attempt).
      menu: menu.filter((entry) => entry !== 'specification'),
    };
  }

  const next = successorOf(items, item.sequence);
  // 6: handed off, then the owner returned before the next step started: row 1 where it went,
  // row 3 the return.
  if (next?.kind === 'return') {
    return {
      mark: 'blocking',
      step,
      result,
      secondary: t('workflowExecution.sessionNotice.history.handedTo', { step: target.stepTitle }),
      ...withCommit,
      next: { icon: 'return', handedOff: false, label: returnedTo(next.to) },
      menu,
    };
  }

  const actor = next?.kind === 'attempt' && next.step === target.step ? next.actor : undefined;
  // 3: the next step has not started: row 3 is omitted, so row 1 names where the work went.
  if (!actor) {
    return {
      mark,
      step,
      result,
      secondary: t('workflowExecution.sessionNotice.history.handedTo', { step: target.stepTitle }),
      ...withCommit,
      menu,
    };
  }

  if (actor.class === 'human') {
    const person = personLabel(t, actor.details.actorId, input.viewer);
    // 4: your own attempt of the next step: said in row 1, no row 3.
    if (person === t('workflowExecution.actor.you')) {
      return {
        mark,
        step,
        result,
        secondary: t('workflowExecution.sessionNotice.history.handedToYou', {
          step: target.stepTitle,
        }),
        ...withCommit,
        menu,
      };
    }

    // 5: another person.
    return {
      mark,
      step,
      result,
      ...withCommit,
      next: { icon: 'person', handedOff: true, label: target.stepTitle, secondary: person },
      menu,
    };
  }

  const other = actor.details.sessionId;

  // 1, 2: the next step's agent ran in another Session (the way there) or in this one.
  return {
    mark,
    step,
    result,
    ...withCommit,
    next: {
      icon: 'session',
      handedOff: true,
      label: target.stepTitle,
      secondary:
        other === sessionId
          ? t('workflowExecution.sessionNotice.history.inThisSession')
          : actorLabel(t, actor, input.viewer, input.titles),
      ...(other !== undefined && other !== sessionId
        ? { open: { kind: 'session' as const, sessionId: other } }
        : {}),
    },
    menu,
  };
}
