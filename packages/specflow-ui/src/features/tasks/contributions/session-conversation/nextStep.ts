import type { TFunction } from 'i18next';
import type {
  AgentOption,
  SessionSelection,
  WorkflowActionProjection,
} from '@nevo/specflow-contracts/workflow';
import { archetypeTitle, offersAgent } from '../../execution/agent/agentOption';
import {
  resolveExecutionTarget,
  type ExecutionTargetSummary,
} from '../../execution/agent/executionTarget';
import type { SessionAttempt } from './sessionStepState';

/** The step the workflow offers next (`ready` / `not-started`), as the projection names it. */
export type StartableStep = Extract<
  WorkflowActionProjection['position'],
  { kind: 'ready' | 'not-started' }
>['next'];

/** The next step Run with agent opens its dialog for: kept as it was when the owner clicked. */
export interface NextStepStart {
  readonly id: string;
  readonly title: string;
  readonly archetype: string | undefined;
  /** The Session choice the clicked action preselects in the dialog (ADR 0030). */
  readonly session?: SessionSelection;
  /** The agent option as the projection named it when the owner clicked. */
  readonly shown?: AgentOption;
}

/**
 * What the workflow offers next and whether Run with agent may start it, from the projection alone,
 * the same for the Session's notice and the next step's preview (and the Now block's rules):
 * - `canRun`: the step's executors include an agent and the start action exists; an agent that
 *   cannot start yet (no agent chosen, a dirty checkout…) is explained by the dialog. While a Git
 *   operation is unfinished only a person's start is left, and `target` names the operation;
 * - `held`: only the commit of an agent's work holds every start in the Specification, still running
 *   (it is read again) or failed (its retry is on its own step).
 */
export interface NextStepOffer {
  readonly next: StartableStep;
  readonly title: string;
  readonly canRun: boolean;
  /** True when the step has an agent option now (as opposed to manual-only). */
  readonly hasAgent: boolean;
  readonly held: 'attempt-commit-pending' | 'attempt-commit-failed' | 'held-suspension' | undefined;
  readonly start: NextStepStart;
  readonly target: ExecutionTargetSummary;
}

export function nextStepOffer(
  projection: WorkflowActionProjection,
  viewedSessionId?: string,
  gitOperation?: NonNullable<Parameters<typeof resolveExecutionTarget>[1]>['gitOperation'],
): NextStepOffer | undefined {
  const { position, actions } = projection;
  if (position.kind !== 'ready' && position.kind !== 'not-started') {
    return undefined;
  }

  const { next } = position;
  const title = next.step.title || next.step.id;
  const start = actions.start;
  const hasAgent = offersAgent(next.agent);
  const offered = (hasAgent || next.human === true) && start !== undefined;
  const held = offered ? start.unavailable?.reason : undefined;
  const target = resolveExecutionTarget(projection, { viewedSessionId, gitOperation });
  if (!target) {
    return undefined;
  }

  // An unfinished Git operation leaves only what a person can still start.
  const heldByGit = target.gitOperation !== undefined;

  return {
    next,
    title,
    canRun: offered && held === undefined && !(heldByGit && !target.manualAvailable),
    hasAgent: hasAgent && !heldByGit,
    held,
    start: {
      id: next.step.id,
      title,
      archetype: next.agent.launch?.archetype,
      shown: next.agent,
    },
    target,
  };
}

/** The agent role's name from the project's configuration (not translated), or "Agent". */
function roleOf(t: TFunction, next: StartableStep): string {
  const launch = next.agent.launch;
  const title = launch ? archetypeTitle(launch.archetype) : '';

  return title === '' ? t('workflowExecution.sessionNotice.next.roleFallback') : title;
}

/**
 * Who does the next step, in one quiet line, the same in the notice and the preview: the agent's
 * role ("Reviewer"), "Reviewer or manually" when the owner may do it too, the owner alone. Where the
 * agent works is the actions' choice, not this line's.
 */
export function whoLine(t: TFunction, next: StartableStep): string {
  if (!offersAgent(next.agent)) {
    return t('workflowExecution.sessionNotice.next.whoYou');
  }

  const role = roleOf(t, next);

  return next.human ? t('workflowExecution.sessionNotice.next.whoAgentOrManual', { role }) : role;
}

/** The owner answered the result: the answer is saved until it is applied (ADR 0049). */
const isAnswered = (
  position: Extract<WorkflowActionProjection['position'], { kind: 'awaiting-confirmation' }>,
) => position.answer?.state === 'saved';

/**
 * Where the workflow is now, for a Session it moved past, in one sentence; said as this step's own
 * later attempt, or its coming again, when the workflow is back at the Session's step.
 */
export function movedOnLine(
  t: TFunction,
  projection: WorkflowActionProjection,
  session: SessionAttempt,
): string {
  const { position } = projection;
  if (
    (position.kind === 'active' || position.kind === 'awaiting-confirmation') &&
    position.step.id === session.stepId &&
    position.attempt.number > session.attempt
  ) {
    const later = { step: position.step.title, attempt: position.attempt.number };

    return position.kind === 'active'
      ? t('workflowExecution.sessionNotice.next.stale.laterAttempt', later)
      : t(
          `workflowExecution.sessionNotice.next.stale.${isAnswered(position) ? 'laterAttemptAnswered' : 'laterAttemptConfirm'}`,
          later,
        );
  }

  if (
    (position.kind === 'ready' || position.kind === 'not-started') &&
    position.next.step.id === session.stepId
  ) {
    const step = position.next.step.title || position.next.step.id;

    return projection.handoff?.kind === 'return'
      ? t('workflowExecution.sessionNotice.next.stale.returned', { step })
      : t('workflowExecution.sessionNotice.next.stale.again', { step });
  }

  switch (position.kind) {
    case 'active':
    case 'waiting':
      return t('workflowExecution.sessionNotice.next.stale.at', { step: position.step.title });
    case 'awaiting-confirmation':
      return t(
        `workflowExecution.sessionNotice.next.stale.${isAnswered(position) ? 'answered' : 'confirm'}`,
        { step: position.step.title },
      );
    case 'ready':
    case 'not-started':
      return t('workflowExecution.sessionNotice.next.stale.next', {
        step: position.next.step.title || position.next.step.id,
      });
    case 'blocked':
      return t('workflowExecution.sessionNotice.next.stale.blocked');
    case 'terminal':
      return position.outcome === 'completed'
        ? t('workflowExecution.sessionNotice.next.stale.completed')
        : t('workflowExecution.sessionNotice.next.stale.abandoned');
  }
}
