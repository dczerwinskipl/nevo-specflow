import type {
  AgentLaunch,
  SessionReuseOption,
  SessionSelection,
  WorkflowActionProjection,
} from '@nevo/specflow-contracts/workflow';
import type { TFunction } from 'i18next';
import { agentNameParts } from '../../../../shared/agents/agentDisplayName';
import type { useAgentTitles } from './modelTitles';
import { offersAgent } from './agentOption';
import { availableReuse, initialSelection, reuseOf } from './sessionChoice';

export type PrimaryExecutionKind = 'run-with-agent' | 'continue-with-agent' | 'execute-manually';

export type TargetSessionKind = 'new-session' | 'current-session' | 'existing-session';

export interface ExecutionTargetSummary {
  readonly primary: PrimaryExecutionKind;
  readonly mode: 'agent' | 'manual';
  readonly sessionSelection?: SessionSelection | undefined;
  readonly sessionKind?: TargetSessionKind | undefined;
  readonly reuseOption?: SessionReuseOption;
  readonly launch?: AgentLaunch;
  readonly workModeTitle?: string;
  readonly alternativeSessions: readonly SessionReuseOption[];
  readonly canStartFreshAlternative: boolean;
  readonly canExecuteManually: boolean;
}

/**
 * Resolves the recommended primary execution action, target Session, and available alternatives
 * from a workflow projection without duplicating engine/runtime eligibility rules.
 */
export function resolveExecutionTarget(
  projection: WorkflowActionProjection,
  options?: {
    readonly viewedSessionId?: string | undefined;
    readonly agentHeld?: boolean | undefined;
    readonly preferAgentWhenUnavailable?: boolean | undefined;
  },
): ExecutionTargetSummary | undefined {
  const { position, actions, checkoutHold } = projection;
  if (position.kind !== 'ready' && position.kind !== 'not-started') {
    return undefined;
  }

  const { next } = position;
  const startAction = actions.start;
  const offers = offersAgent(next.agent);
  const canExecuteManually =
    startAction !== undefined &&
    startAction.unavailable === undefined &&
    checkoutHold?.kind !== 'agent-outcome-unknown';

  if (!offers) {
    return {
      primary: 'execute-manually',
      mode: 'manual',
      alternativeSessions: [],
      canStartFreshAlternative: false,
      canExecuteManually: false,
    };
  }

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

  const agentLeads =
    (next.agent.kind === 'available' && !options?.agentHeld) ||
    options?.preferAgentWhenUnavailable === true;
  const mode: 'agent' | 'manual' = agentLeads || !canExecuteManually ? 'agent' : 'manual';
  const primary: PrimaryExecutionKind =
    mode === 'manual' ? 'execute-manually' : reuseOption ? 'continue-with-agent' : 'run-with-agent';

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
    ? availableReuse(sessionOptions).filter(
        (entry) =>
          !(sessionSelection?.kind === 'reuse' && entry.sessionId === sessionSelection.sessionId),
      )
    : [];
  const canStartFreshAlternative = Boolean(
    sessionOptions?.canStartFresh && sessionSelection?.kind === 'reuse',
  );

  return {
    primary,
    mode,
    ...(sessionSelection ? { sessionSelection } : {}),
    ...(sessionKind ? { sessionKind } : {}),
    ...(reuseOption ? { reuseOption } : {}),
    ...(launch ? { launch } : {}),
    ...(workModeTitle ? { workModeTitle } : {}),
    alternativeSessions,
    canStartFreshAlternative,
    canExecuteManually: mode === 'agent' && canExecuteManually,
  };
}

/** Consistent operation-based primary action label across all execution surfaces. */
export function primaryExecutionLabel(t: TFunction, kind: PrimaryExecutionKind): string {
  switch (kind) {
    case 'run-with-agent':
      return t('workflowExecution.now.runWithAgent');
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

/** Compact provider · model string for an execution target's launch. */
export function compactAgentLabel(
  launch: AgentLaunch,
  titles: ReturnType<typeof useAgentTitles>,
  sessionId?: string,
): string {
  const sessionTitles = sessionId ? titles.session?.(sessionId) : undefined;
  const parts = agentNameParts({
    provider: launch.provider,
    model: launch.model,
    catalogue: titles.catalogue,
    ...(sessionTitles ?? {}),
  });

  return [parts.provider, parts.model].filter(Boolean).join(' · ');
}
