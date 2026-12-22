import type { TFunction } from 'i18next';
import type {
  SessionReuseOption,
  SessionSelection,
  WorkflowActionProjection,
} from '@nevo/specflow-contracts/workflow';
import { archetypeTitle, offersAgent } from '../../execution/agent/agentOption';
import {
  resolveExecutionTarget,
  type ExecutionTargetSummary,
} from '../../execution/agent/executionTarget';
import { availableReuse, reuseSelection } from '../../execution/agent/sessionChoice';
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
  /** The Sessions to continue as the projection named them, for the dialog to keep a chosen one. */
  readonly reuse?: readonly SessionReuseOption[];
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
  /** True when the step has an agent option (as opposed to manual-only). */
  readonly hasAgent: boolean;
  readonly held: 'attempt-commit-pending' | 'attempt-commit-failed' | 'held-suspension' | undefined;
  readonly start: NextStepStart;
  readonly target: ExecutionTargetSummary;
}

export function nextStepOffer(
  projection: WorkflowActionProjection,
  viewedSessionId?: string,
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
  const target = resolveExecutionTarget(projection, {
    viewedSessionId,
    preferAgentWhenUnavailable: true,
  });
  if (!target) {
    return undefined;
  }

  return {
    next,
    title,
    canRun: offered && held === undefined,
    hasAgent,
    held,
    start: {
      id: next.step.id,
      title,
      archetype: next.agent.launch?.archetype,
      ...(next.agent.session ? { reuse: next.agent.session.reuse } : {}),
    },
    target,
  };
}

/**
 * A way to start the next step from the Session's notice and the next step's preview, with the
 * Session choice it preselects in the start dialog: only a new Session (`run-fresh`), or a new
 * Session and one to continue (`here`: the Session the owner looks at; `earlier`: another one). Only
 * starts available now are offered; the workflow's preferred one is primary, a new Session when the
 * preferred Session cannot be continued. With three choices the dialog has the third.
 */
export interface NextStepAction {
  readonly kind: 'run-fresh' | 'fresh' | 'here' | 'earlier';
  readonly selection: SessionSelection;
  readonly primary: boolean;
}

const FRESH: SessionSelection = { kind: 'fresh' };

export function nextStepActions(next: StartableStep, sessionId: string): readonly NextStepAction[] {
  const options = next.agent.session;
  const run: NextStepAction = { kind: 'run-fresh', selection: FRESH, primary: true };
  // What can start now, before any preference: a new Session, and the Sessions to continue.
  const available = options ? availableReuse(options) : [];
  const fresh = options === undefined || options.canStartFresh;
  // Nothing to continue: a new Session (when it cannot start either, its dialog says why).
  if (!options || available.length === 0) {
    return [run];
  }

  const preferred = options.preferred;
  const preferredReuse =
    preferred.kind === 'reuse'
      ? available.find((entry) => entry.sessionId === preferred.sessionId)
      : undefined;
  // The preferred Session, else the one the owner looks at, else the run's latest one.
  const reuse =
    preferredReuse ?? available.find((entry) => entry.sessionId === sessionId) ?? available[0]!;
  // A new Session is primary when the workflow prefers it, and when the preferred Session cannot be
  // continued now: no other Session takes its place silently (decision 5); another one that can be
  // continued is offered beside it, as the owner's explicit choice.
  const freshPrimary = fresh && (preferred.kind === 'fresh' || preferredReuse === undefined);
  const continued: NextStepAction = {
    kind: reuse.sessionId === sessionId ? 'here' : 'earlier',
    selection: reuseSelection(reuse),
    primary: !freshPrimary,
  };
  // A new Session that cannot start now is not offered beside one that can be continued.
  if (!fresh) {
    return [continued];
  }

  const newSession: NextStepAction = { kind: 'fresh', selection: FRESH, primary: freshPrimary };

  // The primary one last, as in every footer and notice.
  return freshPrimary ? [continued, newSession] : [newSession, continued];
}

export function nextStepActionLabel(t: TFunction, action: NextStepAction): string {
  // Literal keys, so the catalogue check sees each of them.
  switch (action.kind) {
    case 'run-fresh':
      return t('workflowExecution.sessionNotice.next.runFresh');
    case 'fresh':
      return t('workflowExecution.sessionNotice.next.newSession');
    case 'here':
      return t('workflowExecution.sessionNotice.next.continueHere');
    case 'earlier':
      return t('workflowExecution.sessionNotice.next.earlierSession');
  }
}

/** The whole meaning of a shortened label: its tooltip and accessible description (the name stays the visible label). */
export function nextStepActionDescription(
  t: TFunction,
  action: NextStepAction,
): string | undefined {
  return action.kind === 'earlier'
    ? t('workflowExecution.sessionNotice.next.continueEarlier')
    : undefined;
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

/**
 * How the next step runs, in a sentence or two, as the workflow prefers to start it (D18, ADR
 * 0030): every agent start gets the step's brief, which carries the previous step's hand-off (its
 * result, the files it names and the workflow's context); a new Session never carries this
 * conversation; a continued Session keeps its own. The owner's own part, when they may do it too.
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
  // How the notice's primary start runs: always a start that is available now.
  const primary =
    nextStepActions(next, sessionId).find((action) => action.primary)?.selection ?? FRESH;
  const where =
    primary.kind === 'fresh' ? 'fresh' : primary.sessionId === sessionId ? 'here' : 'reuse';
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
