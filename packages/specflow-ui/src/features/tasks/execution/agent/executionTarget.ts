import type {
  AgentLaunch,
  AgentOption,
  SessionReuseOption,
  SessionSelection,
  WorkflowActionProjection,
} from '@nevo/specflow-contracts/workflow';
import type { GitOperation } from '@nevo/specflow-contracts/documents';
import type { TFunction } from 'i18next';
import { agentDisplayName } from '../../../../shared/agents/agentDisplayName';
import { gitOperationOf, offersAgent, type UnavailableAgent } from './agentOption';
import type { useAgentTitles } from './modelTitles';
import { initialSelection, menuReuse, reuseOf } from './sessionChoice';

export type PrimaryExecutionKind =
  'run-with-agent' | 'continue-with-agent' | 'configure-agent' | 'execute-manually';

export type TargetSessionKind = 'new-session' | 'current-session' | 'existing-session';

const CONFIG_REASONS = new Set<string>(['provider-not-chosen', 'model-missing']);

/** None of the role's agents can run now, also not one the owner chooses: nothing to configure. */
const nobodyCanStart = (agent: AgentOption): boolean =>
  agent.kind === 'unavailable' &&
  agent.reason === 'provider-not-ready' &&
  agent.cause !== 'sessions-disabled' &&
  agent.providerRequired === true;

function needsAgentConfiguration(agent: AgentOption): boolean {
  if (nobodyCanStart(agent)) {
    return false;
  }

  return (
    (agent.kind === 'unavailable' && CONFIG_REASONS.has(agent.reason)) ||
    agent.providerRequired === true ||
    agent.modelRequired === true
  );
}

/**
 * A working agent holds the checkout: the start only waits, and its dialog follows that wait (ADR 0030
 * decision 8). While the holder's outcome is unknown waiting does not help; that is resolved first.
 */
function waitsForCheckout(agent: AgentOption): boolean {
  return (
    agent.kind === 'unavailable' &&
    agent.reason === 'checkout-busy' &&
    agent.cause === undefined &&
    agent.holder?.kind !== 'agent-outcome-unknown'
  );
}

export interface ExecutionTargetSummary {
  /** Recommended primary action kind. */
  readonly primary: PrimaryExecutionKind;
  /** Whether the recommended primary action is agent-based or manual. */
  readonly mode: 'agent' | 'manual';
  /** Whether the recommended primary action can actually execute (or open config) right now. */
  readonly canExecutePrimary: boolean;
  /** Whether agent execution is configured and ready to run. */
  readonly agentAvailable: boolean;
  /** Whether agent execution requires configuration (provider/model) before running. */
  readonly agentNeedsConfiguration: boolean;
  /** Whether manual execution is currently available (`next.human` and `actions.start`). */
  readonly manualAvailable: boolean;
  /** Why manual execution is shown as a fallback when an agent step cannot run its agent. */
  readonly fallbackReason?: 'agent-unconfigured' | 'agent-unavailable' | undefined;
  /** Unavailable agent details from the workflow projection when agent is unavailable or blocked. */
  readonly unavailableAgent?: UnavailableAgent | undefined;
  /** Optional explicit reason when agent is held (e.g. by another task's pending outcome). */
  readonly fallbackDetail?: string | undefined;
  /**
   * The step waits for the commit of an agent's finished work, whatever its own agent could do:
   * failed, or still running; `step` when that commit is what waits (not a stash or a discard).
   */
  readonly commitWait?: { readonly failed: boolean; readonly step?: string };
  /**
   * The unfinished Git operation the step waits for: no agent starts, and with `manualAvailable`
   * false nobody does. It is said by its name in place of the agent.
   */
  readonly gitOperation?: Partial<GitOperation> | undefined;
  /** Step title from the workflow projection for formatting fallback details. */
  readonly stepTitle?: string | undefined;
  /** Target session kind for compact display (undefined when sessionOptions are absent). */
  readonly sessionKind?: TargetSessionKind | undefined;
  /** Reused session option when sessionKind is 'current-session' or 'existing-session'. */
  readonly reuseOption?: SessionReuseOption;
  /** Launch info (provider, model, effort) for compact display when known. */
  readonly launch?: AgentLaunch;
  /** Work mode title when known. */
  readonly workModeTitle?: string;
  /** Alternative session options (excluding the primary selection) that are available now. */
  readonly alternativeSessions: readonly SessionReuseOption[];
  /** Whether "Start in a new session" is an available alternative (when primary is 'continue-with-agent'). */
  readonly canStartFreshAlternative: boolean;
  /** Whether manual execution is available as an alternative (when primary is agent-based). */
  readonly canExecuteManually: boolean;
}

/**
 * Resolves the recommended primary execution action, availability, target Session, and alternatives
 * from a workflow projection without duplicating engine/runtime eligibility rules.
 *
 * View context (e.g. `viewedSessionId`) only affects target presentation, never availability policy.
 */
export function resolveExecutionTarget(
  projection: WorkflowActionProjection,
  options?: {
    readonly viewedSessionId?: string | undefined;
    readonly agentHeld?: boolean | undefined;
    readonly agentHeldReason?: string | undefined;
    /** The Git operation the checkout is in the middle of, by the Git state: for whom it holds the step. */
    readonly gitOperation?: {
      readonly agent: Partial<GitOperation> | undefined;
      readonly anyone: Partial<GitOperation> | undefined;
    };
  },
): ExecutionTargetSummary | undefined {
  const { position, actions, checkoutHold } = projection;
  if (position.kind !== 'ready' && position.kind !== 'not-started') {
    return undefined;
  }

  const { next } = position;
  const startAction = actions.start;
  const offers = offersAgent(next.agent);
  const holdsAll = options?.gitOperation?.anyone;
  const gitOperation =
    holdsAll ?? (offers ? (options?.gitOperation?.agent ?? gitOperationOf(next.agent)) : undefined);
  const heldByGit = gitOperation ? { gitOperation } : {};
  const startAllowed =
    startAction !== undefined &&
    startAction.unavailable === undefined &&
    holdsAll === undefined &&
    checkoutHold?.kind !== 'agent-outcome-unknown';
  const manualAvailable = next.human !== false && startAllowed;
  const agentAllowed =
    options?.agentHeld !== true &&
    gitOperation === undefined &&
    checkoutHold?.kind !== 'agent-outcome-unknown' &&
    startAction?.unavailable === undefined;

  const wait = startAction?.unavailable;
  const { attemptCommit } = projection;
  const commitStep =
    attemptCommit?.action === 'work-set-aside' || attemptCommit?.action === 'work-discard'
      ? undefined
      : attemptCommit?.stepTitle;
  const commitWait =
    wait && wait.reason !== 'held-suspension'
      ? {
          commitWait: {
            failed: wait.reason === 'attempt-commit-failed',
            ...(commitStep ? { step: commitStep } : {}),
          },
        }
      : {};

  if (!offers) {
    return {
      ...commitWait,
      ...heldByGit,
      primary: 'execute-manually',
      mode: 'manual',
      canExecutePrimary: manualAvailable,
      agentAvailable: false,
      agentNeedsConfiguration: false,
      manualAvailable,
      alternativeSessions: [],
      canStartFreshAlternative: false,
      canExecuteManually: false,
    };
  }

  const agentNeedsConfiguration = needsAgentConfiguration(next.agent);
  const agentAvailable = next.agent.kind === 'available' && agentAllowed;
  const canOpenAgentDialog =
    agentAllowed && (agentNeedsConfiguration || waitsForCheckout(next.agent));

  const sessionOptions = next.agent.session;
  const sessionSelection: SessionSelection | undefined = sessionOptions
    ? initialSelection(sessionOptions)
    : undefined;
  const reuseOption =
    sessionOptions && sessionSelection ? reuseOf(sessionOptions, sessionSelection) : undefined;
  const sessionKind: TargetSessionKind | undefined =
    sessionSelection === undefined
      ? undefined
      : sessionSelection.kind === 'fresh' || !reuseOption
        ? 'new-session'
        : options?.viewedSessionId && reuseOption.sessionId === options.viewedSessionId
          ? 'current-session'
          : 'existing-session';

  const mode: 'agent' | 'manual' =
    agentAvailable || canOpenAgentDialog || !manualAvailable ? 'agent' : 'manual';
  const canExecutePrimary =
    mode === 'manual' ? manualAvailable : agentAvailable || canOpenAgentDialog;
  const primary: PrimaryExecutionKind =
    mode === 'manual'
      ? 'execute-manually'
      : reuseOption
        ? // The Session names its agent and model: a missing default matters only to a new Session.
          'continue-with-agent'
        : agentNeedsConfiguration
          ? 'configure-agent'
          : 'run-with-agent';
  const fallbackReason =
    mode === 'manual'
      ? agentNeedsConfiguration
        ? 'agent-unconfigured'
        : 'agent-unavailable'
      : undefined;
  const fallbackDetail =
    mode === 'manual' && options?.agentHeld ? options.agentHeldReason : undefined;

  const launch = reuseOption
    ? reuseOption.launch
    : !next.agent.providerRequired && !next.agent.modelRequired
      ? next.agent.launch
      : undefined;
  const workModeTitle = reuseOption
    ? reuseOption.workMode?.title
    : next.agent.kind === 'available' && !next.agent.providerRequired && !next.agent.modelRequired
      ? next.agent.workMode?.title
      : undefined;

  const alternativeSessions = sessionOptions
    ? menuReuse(sessionOptions).filter(
        (entry) =>
          !(sessionSelection?.kind === 'reuse' && entry.sessionId === sessionSelection.sessionId),
      )
    : [];
  const canStartFreshAlternative = Boolean(
    sessionOptions?.canStartFresh && sessionSelection?.kind === 'reuse',
  );

  return {
    ...commitWait,
    ...heldByGit,
    primary,
    mode,
    canExecutePrimary,
    agentAvailable,
    agentNeedsConfiguration,
    manualAvailable,
    stepTitle: next.step.title || next.step.id,
    ...(fallbackReason ? { fallbackReason } : {}),
    ...(fallbackDetail ? { fallbackDetail } : {}),
    // An operation is no fault of the agent: it is named for itself.
    ...(!gitOperation && (fallbackReason || !canExecutePrimary) && next.agent.kind === 'unavailable'
      ? { unavailableAgent: next.agent }
      : {}),
    ...(sessionKind ? { sessionKind } : {}),
    ...(reuseOption ? { reuseOption } : {}),
    ...(launch ? { launch } : {}),
    ...(workModeTitle ? { workModeTitle } : {}),
    alternativeSessions,
    canStartFreshAlternative,
    canExecuteManually: mode === 'agent' && manualAvailable,
  };
}

/**
 * Consistent operation-based primary action label across all execution surfaces. An ellipsis says
 * that the start dialog opens first; the dialog's own button, without one, starts the agent.
 */
export function primaryExecutionLabel(t: TFunction, kind: PrimaryExecutionKind): string {
  switch (kind) {
    // The same start dialog: what is still to choose is said beside the button, not in its name.
    case 'run-with-agent':
    case 'configure-agent':
      return t('workflowExecution.execution.runWithAgent');
    case 'continue-with-agent':
      return t('workflowExecution.execution.continueWithAgent');
    case 'execute-manually':
      return t('workflowExecution.execution.executeManually');
  }
}

/** Human-readable display name for a reusable Session option. */
export function reuseSessionDisplayTitle(
  t: TFunction,
  entry: SessionReuseOption,
  sessionTitle?: string,
): string {
  return (
    sessionTitle ??
    (entry.origin.stepTitle
      ? t('workflowExecution.agent.session.originTitle', {
          step: entry.origin.stepTitle,
          attempt: entry.origin.attempt,
        })
      : t('workflowExecution.agent.session.earlier'))
  );
}

/** Compact provider · model [· effort] string for an execution target's launch. */
export function compactAgentLabel(
  launch: AgentLaunch,
  titles: ReturnType<typeof useAgentTitles>,
  sessionId?: string,
): string {
  const sessionTitles = sessionId ? titles.session?.(sessionId) : undefined;

  return agentDisplayName({
    provider: launch.provider,
    model: launch.model,
    ...(launch.effort ? { effort: launch.effort } : {}),
    catalogue: titles.catalogue,
    ...(sessionTitles ?? {}),
  });
}
