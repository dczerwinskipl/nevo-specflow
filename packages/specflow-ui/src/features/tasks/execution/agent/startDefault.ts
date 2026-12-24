import type {
  AgentLaunch,
  AgentOption,
  SessionReuseOption,
} from '@nevo/specflow-contracts/workflow';
import type { TFunction } from 'i18next';
import { agentDisplayName } from '../../../../shared/agents/agentDisplayName';
import type { AgentCatalogue } from '../../../sessions';
import { reuseSessionDisplayTitle } from './executionTarget';
import { initialSelection, reuseOf } from './sessionChoice';

/** What the start dialog selects while the owner changed nothing (ADR 0030 decision 9). */
export type StartDefault =
  | { readonly kind: 'session'; readonly session: SessionReuseOption }
  | { readonly kind: 'agent'; readonly launch: AgentLaunch }
  | { readonly kind: 'none' };

/** `undefined`: the option names no default (a blocker without a launch). */
export function startDefaultOf(option: AgentOption | undefined): StartDefault | undefined {
  if (!option?.launch) {
    return undefined;
  }

  const { session } = option;
  const reuse = session && reuseOf(session, initialSelection(session));

  return reuse ? { kind: 'session', session: reuse } : freshDefaultOf(option);
}

/** The agent of a new Session, whatever Session is the default. */
export function freshDefaultOf(option: AgentOption | undefined): StartDefault | undefined {
  const launch = option?.launch;

  return launch && (launch.provider === '' ? { kind: 'none' } : { kind: 'agent', launch });
}

export function sameDefault(a: StartDefault, b: StartDefault): boolean {
  if (a.kind === 'session' && b.kind === 'session') {
    return a.session.sessionId === b.session.sessionId;
  }

  return a.kind === 'agent' && b.kind === 'agent'
    ? a.launch.provider === b.launch.provider &&
        a.launch.model === b.launch.model &&
        a.launch.effort === b.launch.effort
    : a.kind === b.kind;
}

/**
 * The checked option with the default a refused start answered with: the choice goes on from the
 * facts of now. What the refusal leaves out is no longer so (a stop that ended), never kept from the
 * check; only what is not about the default stays.
 */
export function withDefaultOf(checked: AgentOption, refused: AgentOption): AgentOption {
  const {
    launch,
    session: _session,
    recommendation: _recommendation,
    stoppedProviders: _stopped,
    roleAgents: _roleAgents,
    providerRequired: _provider,
    modelRequired: _model,
    ...rest
  } = checked;

  return {
    ...rest,
    launch: refused.launch ?? launch,
    ...(refused.session ? { session: refused.session } : {}),
    ...(refused.recommendation ? { recommendation: refused.recommendation } : {}),
    ...(refused.stoppedProviders ? { stoppedProviders: refused.stoppedProviders } : {}),
    ...(refused.roleAgents ? { roleAgents: refused.roleAgents } : {}),
    ...(refused.providerRequired ? { providerRequired: true } : {}),
    ...(refused.modelRequired ? { modelRequired: true } : {}),
  } as AgentOption;
}

/** An agent by its titles in the catalogue ("Codex · GPT-6.3-Astra · high"). */
export function launchLabel(
  launch: Pick<AgentLaunch, 'provider' | 'model' | 'effort'>,
  catalogue: AgentCatalogue,
): string {
  const providerOf = (id: string) =>
    catalogue.status === 'ready'
      ? catalogue.providers.find((provider) => provider.providerId === id)
      : undefined;

  return agentDisplayName({
    provider: launch.provider,
    model: launch.model,
    ...(launch.effort ? { effort: launch.effort } : {}),
    catalogue: {
      provider: (id) => providerOf(id)?.title,
      model: (id, modelId) =>
        (id === undefined ? undefined : providerOf(id))?.models.find(
          (model) => model.modelId === modelId,
        )?.title,
    },
  });
}

export function startDefaultLabel(
  t: TFunction,
  value: StartDefault,
  catalogue: AgentCatalogue,
): string {
  switch (value.kind) {
    case 'session':
      return reuseSessionDisplayTitle(t, value.session);
    case 'agent':
      return launchLabel(value.launch, catalogue);
    case 'none':
      return t('workflowExecution.agent.recommendation.none');
  }
}
