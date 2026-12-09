import type { TFunction } from 'i18next';
import { useNavigate } from '@tanstack/react-router';
import type { SessionStepAttempt } from '@nevo/specflow-contracts/sessions';
import type { WorkflowActionProjection, WorkflowActor } from '@nevo/specflow-contracts/workflow';
import { useSpecificationActions } from '../../read-model';
import { useTaskActions } from '../../authoring/useTaskAuthoring';
import { SPECIFICATION_NOW_HEADING } from '../../execution/specification/SpecificationWorkflow';
import { TASK_NOW_HEADING } from '../../execution/TaskNow';

/**
 * The workflow projection of the Session's subject: its Task's, else its Specification's. It is read
 * again whenever the owner comes back to the tab (it becomes visible again), however fresh the last
 * read: what another tab or Session did shows then, without a poll (workflow-execution.md "Continue
 * from the agent's Session").
 */
export function useSubjectProjection(specId: string, taskId: string | undefined, enabled: boolean) {
  const specification = useSpecificationActions(specId, enabled && taskId === undefined, 'always');
  const task = useTaskActions(specId, taskId ?? '', enabled && taskId !== undefined, 'always');

  return taskId === undefined ? specification : task;
}

/**
 * Where a Session's workflow notice shows: above the Composer while the owner can act on it here
 * (or it settles by itself), else flat in the transcript at the end of the Turn that finished the
 * attempt it speaks of.
 */
export type NoticePlacement = 'composer' | 'history';

/**
 * The Session's latest step attempt of the subject it was made for (`stepAttempts`, oldest first):
 * the one whose finishing Turn the Session's current notice ends once nothing is left to do here.
 */
export function latestSessionAttempt(
  attempts: readonly SessionStepAttempt[],
  taskId: string | undefined,
): SessionStepAttempt | undefined {
  return attempts.findLast((attempt) => attempt.taskId === taskId);
}

/** The step's active attempt works in another Session than this one. */
export function goesOnElsewhere(
  projection: WorkflowActionProjection | undefined,
  sessionId: string,
  stepId: string,
): boolean {
  const view = projection?.agentAttempt;

  return (
    projection?.position.kind === 'active' &&
    view !== undefined &&
    view.sessionId !== sessionId &&
    view.step === stepId
  );
}

/** The step attempt a Session was made for (`session.agentStep`), and its subject. */
export interface SessionAttempt {
  readonly sessionId: string;
  readonly specId: string;
  /** The Task, for a Task's step; none for the Specification's own. */
  readonly taskId?: string | undefined;
  readonly stepId: string;
  readonly attempt: number;
}

/** The Session an agent actor ran in, when the record names it. */
function sessionOfActor(actor: WorkflowActor | undefined): string | undefined {
  return actor?.class === 'agent' ? actor.details.sessionId : undefined;
}

/**
 * How this Session's attempt ended, when the projection proves the workflow's current position
 * came from it; `undefined` otherwise:
 * - `confirmation`: its result waits for the owner (`awaiting-confirmation` of this attempt);
 * - `commit`: its commit waits or failed (`attemptCommit` names this subject and this attempt: the
 *   hold covers the whole Specification, so another Task's attempt of the same step is not it);
 * - `handoff`: the latest hand-off is its finish, and no later attempt of that step started since.
 *
 * "This Session's attempt": the attempt's agent ran in this Session where the record names the
 * Session (an agent attempt does; a Session reused by a later attempt or step is still this one),
 * else the attempt the Session was made for (`agentStep`). A Return or a rejected result makes the
 * hand-off a return (never this attempt's), and the subject's own projection holds only its own
 * hand-offs, so a Task Session never matches a Specification's.
 */
export function sessionAttemptEnd(
  projection: WorkflowActionProjection,
  session: SessionAttempt,
): 'confirmation' | 'commit' | 'handoff' | undefined {
  const { position, attemptCommit, handoff } = projection;
  const ranHere = (step: string, attempt: number, actor?: WorkflowActor) => {
    const recorded = sessionOfActor(actor);

    return recorded !== undefined
      ? recorded === session.sessionId
      : step === session.stepId && attempt === session.attempt;
  };

  if (
    position.kind === 'awaiting-confirmation' &&
    ranHere(position.step.id, position.attempt.number, position.attempt.actor)
  ) {
    return 'confirmation';
  }

  // The hold names the subject and the attempt, not the Session: the attempt is this Session's when
  // the hand-off from it names this Session's agent, else when the Session was made for it.
  if (
    attemptCommit?.subject.specId === session.specId &&
    attemptCommit.subject.taskId === session.taskId
  ) {
    const from =
      handoff?.kind === 'transition' &&
      handoff.from.step === attemptCommit.step &&
      handoff.from.attempt === attemptCommit.attempt
        ? handoff.from
        : undefined;
    if (ranHere(attemptCommit.step, attemptCommit.attempt, from?.actor)) {
      return 'commit';
    }
  }

  if (handoff?.kind !== 'transition') {
    return undefined;
  }

  const { from } = handoff;
  // A later attempt of the same step started after this finish: the hand-off is no longer news.
  const later =
    (position.kind === 'active' || position.kind === 'awaiting-confirmation') &&
    position.step.id === from.step &&
    position.attempt.number > from.attempt;

  return !later && ranHere(from.step, from.attempt, from.actor) ? 'handoff' : undefined;
}

/**
 * What the workflow says about the attempt a Session was made for, from the projection alone:
 * - `continue`: an agent attempt of the step is open, here or (the same step) in another Session:
 *   the Continue notice (stopped agent, Resume agent, or the way to that Session);
 * - `ended`: this Session's attempt is over and the current position provably came from it
 *   ({@link sessionAttemptEnd});
 * - `stale`: the workflow moved past this attempt, or the projection cannot prove it did not: one
 *   quiet line, no action (an older Session never offers a step that is not its own next);
 * - `none`: nothing to say (not read yet, or this attempt is still the active one).
 */
export type SessionStepState = 'continue' | 'ended' | 'stale' | 'none';

export function sessionStepState(
  projection: WorkflowActionProjection | undefined,
  session: SessionAttempt,
): SessionStepState {
  if (!projection) {
    return 'none';
  }

  const { position, agentAttempt } = projection;
  if (
    position.kind === 'active' &&
    agentAttempt !== undefined &&
    (agentAttempt.sessionId === session.sessionId ||
      goesOnElsewhere(projection, session.sessionId, session.stepId))
  ) {
    return 'continue';
  }

  if (sessionAttemptEnd(projection, session) !== undefined) {
    return 'ended';
  }

  // This attempt is still the step's active one (no agent attempt view for it): nothing to add.
  if (
    position.kind === 'active' &&
    position.step.id === session.stepId &&
    position.attempt.number === session.attempt
  ) {
    return 'none';
  }

  return 'stale';
}

/**
 * The way to the subject's Now block, named by what it opens ("Open the Task", "Open the
 * Specification"), the same in every notice of the Session and in the next step's preview.
 */
export function openSubjectLabel(t: TFunction, taskId: string | undefined): string {
  return taskId === undefined
    ? t('workflowExecution.sessionNotice.next.openSpecification')
    : t('workflowExecution.sessionNotice.next.openTask');
}

/**
 * Leads to the subject's Now block, where the step's reasons, actions and decisions are (Confirm and
 * Reject included): on the Task, or on the Specification's Overview.
 */
export function useShowStep(
  specId: string,
  taskId: string | undefined,
  collection: 'current' | 'archive',
) {
  const navigate = useNavigate();

  // The Now block itself (its heading, scrolled into view and focused by the application's in-page
  // section anchors): the step's reasons, actions and decisions are there, not at the page top.
  return () =>
    void (taskId === undefined
      ? navigate({
          to: '/specs/$specId',
          params: { specId },
          search: { collection },
          hash: SPECIFICATION_NOW_HEADING,
        })
      : navigate({
          to: '/specs/$specId/tasks/$taskId',
          params: { specId, taskId },
          search: { collection },
          hash: TASK_NOW_HEADING,
        }));
}

/** The Specification's Tasks page, where Confirm's drafts and decisions are (Now's "See tasks"). */
export function useOpenTasks(specId: string, collection: 'current' | 'archive') {
  const navigate = useNavigate();

  return () =>
    void navigate({ to: '/specs/$specId/tasks', params: { specId }, search: { collection } });
}
