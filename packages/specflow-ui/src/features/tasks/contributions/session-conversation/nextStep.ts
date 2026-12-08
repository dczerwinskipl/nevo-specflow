import type { TFunction } from 'i18next';
import type { WorkflowActionProjection } from '@nevo/specflow-contracts/workflow';
import { archetypeTitle, offersAgent } from '../../execution/agent/agentOption';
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
}

/**
 * What the workflow offers next and whether Run with agent may start it, from the projection alone,
 * the same for the Session's notice and the next step's preview (and the Now block's rules):
 * - `canRun`: the step's executors include an agent and the start action exists; an agent that
 *   cannot start yet (no agent chosen, a dirty checkout…) is explained by the dialog;
 * - `held`: only the commit of an agent's work holds every start in the Specification, still running
 *   (it is read again) or failed (its retry is on its own step).
 */
export interface NextStepOffer {
  readonly next: StartableStep;
  readonly title: string;
  readonly canRun: boolean;
  readonly held: 'attempt-commit-pending' | 'attempt-commit-failed' | undefined;
  readonly start: NextStepStart;
}

export function nextStepOffer(projection: WorkflowActionProjection): NextStepOffer | undefined {
  const { position, actions } = projection;
  if (position.kind !== 'ready' && position.kind !== 'not-started') {
    return undefined;
  }

  const { next } = position;
  const title = next.step.title || next.step.id;
  const start = actions.start;
  const offered = offersAgent(next.agent) && start !== undefined;
  const held = offered ? start.unavailable?.reason : undefined;

  return {
    next,
    title,
    canRun: offered && held === undefined,
    held,
    start: { id: next.step.id, title, archetype: next.agent.launch?.archetype },
  };
}

type SessionPlace = 'here' | 'reuse' | 'fresh';

/** Where the agent works: this Session, its own earlier Session, or a new one. */
function placeOf(next: StartableStep, sessionId: string): SessionPlace {
  const launch = next.agent.launch;
  if (launch?.session.mode !== 'reuse') {
    return 'fresh';
  }

  return launch.session.sessionId === sessionId ? 'here' : 'reuse';
}

/** The agent role's name from the project's configuration (not translated), or "Agent". */
function roleOf(t: TFunction, next: StartableStep): string {
  const launch = next.agent.launch;
  const title = launch ? archetypeTitle(launch.archetype) : '';

  return title === '' ? t('workflowExecution.sessionNotice.next.roleFallback') : title;
}

/**
 * Who does the next step and where, in one quiet line: the agent's role and its Session ("Reviewer ·
 * Independent review · New session"), "Reviewer (new session) or you" when the owner may do it too;
 * the owner alone.
 */
export function whoLine(t: TFunction, next: StartableStep, sessionId: string): string {
  if (!offersAgent(next.agent)) {
    return t('workflowExecution.sessionNotice.next.whoYou');
  }

  const role = roleOf(t, next);
  const where = placeOf(next, sessionId);
  // Literal keys, so the catalogue check sees each of them.
  const session = {
    here: t('workflowExecution.sessionNotice.next.session.here'),
    reuse: t('workflowExecution.sessionNotice.next.session.reuse'),
    fresh: t('workflowExecution.sessionNotice.next.session.fresh'),
  }[where];
  // An unavailable option says so too: its dialog explains why it cannot start yet.
  if (next.agent.independent) {
    return t('workflowExecution.sessionNotice.next.whoIndependent', { role, session });
  }

  if (!next.human) {
    return t('workflowExecution.sessionNotice.next.whoAgentOnly', { role, session });
  }

  // In the sentence's middle ("Reviewer (new session) or you").
  const sessionInline = {
    here: t('workflowExecution.sessionNotice.next.sessionInline.here'),
    reuse: t('workflowExecution.sessionNotice.next.sessionInline.reuse'),
    fresh: t('workflowExecution.sessionNotice.next.sessionInline.fresh'),
  }[where];

  return t('workflowExecution.sessionNotice.next.whoAgent', { role, session: sessionInline });
}

/**
 * How the next step runs in the notice's few words, only where that changes what the owner expects
 * ("Independent review", "Agent or you", "You do this step"); `undefined` for an agent's ordinary
 * step. The role, its Session and the purpose are in the preview.
 */
export function modeLine(t: TFunction, next: StartableStep): [string] | undefined {
  if (!offersAgent(next.agent)) {
    return [t('workflowExecution.sessionNotice.next.modeYou')];
  }

  if (next.agent.independent) {
    return [t('workflowExecution.sessionNotice.next.modeIndependent')];
  }

  return next.human ? [t('workflowExecution.sessionNotice.next.modeAgentOrYou')] : undefined;
}

/**
 * How the next step runs, in a sentence or two, as the start really hands it over (D18): every
 * agent start gets the step's brief, which carries the previous step's hand-off (its result, the
 * files it names and the workflow's context); a new Session, independent or not, never carries this
 * conversation; a reused Session keeps its own. The owner's own part, when they may do it too.
 */
export function executionLine(
  t: TFunction,
  next: StartableStep,
  sessionId: string,
  /** The step is a Task's: its brief carries the Task and its context; a Specification's does not. */
  forTask: boolean,
): string | undefined {
  // The owner's own step: the who line already says so, the way to the step is under it.
  if (!offersAgent(next.agent)) {
    return undefined;
  }

  const role = roleOf(t, next);
  // The who line above names the role, independence and the Session: this says what the agent sees
  // and receives (an independent step always starts a new Session).
  const where = next.agent.independent ? 'fresh' : placeOf(next, sessionId);
  const agent = {
    here: t('workflowExecution.sessionNotice.preview.execution.here', { role }),
    reuse: t('workflowExecution.sessionNotice.preview.execution.reuse', { role }),
    fresh: forTask
      ? t('workflowExecution.sessionNotice.preview.execution.fresh', { role })
      : t('workflowExecution.sessionNotice.preview.execution.freshSpecification', { role }),
  }[where];

  return next.human
    ? `${agent} ${t('workflowExecution.sessionNotice.preview.execution.orYou')}`
    : agent;
}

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
      : t('workflowExecution.sessionNotice.next.stale.laterAttemptConfirm', later);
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
      return t('workflowExecution.sessionNotice.next.stale.confirm', {
        step: position.step.title,
      });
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
