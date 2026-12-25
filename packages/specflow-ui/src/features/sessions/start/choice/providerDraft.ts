import type { ProviderDescriptor } from '@nevo/specflow-contracts/sessions';
import type { StartProvider } from '../catalogue/startCatalogue';

export interface ProviderModelChoice {
  readonly providerId: string;
  readonly modelId: string;
  readonly effort?: string;
}

/** Default stays Default; an explicit effort survives only when the model offers it. */
export function offeredEffort(
  effort: string | undefined,
  efforts: readonly string[],
): string | undefined {
  return effort !== undefined && efforts.includes(effort) ? effort : undefined;
}

/** An agent as a role's settings name it; what they do not name is absent. */
export interface RoleAgent {
  readonly provider: string;
  readonly model?: string;
  readonly effort?: string;
}

/**
 * The provider a role's new Session starts with, of the ones that can start now: the first the role
 * names, in its order of preference, else the first there is.
 */
export function roleProvider<Provider extends { readonly id: string }>(
  startable: readonly Provider[],
  roleAgents: readonly RoleAgent[] | undefined,
): Provider | undefined {
  for (const { provider } of roleAgents ?? []) {
    const named = startable.find(({ id }) => id === provider);
    if (named) {
      return named;
    }
  }

  return startable[0];
}

/**
 * What a new Session on a provider starts with: the model and effort the role names for it, when the
 * provider offers them (a model also by the version it runs now), else the provider's first model.
 */
export function roleChoice(
  provider: Pick<ProviderDescriptor, 'providerId' | 'models'>,
  roleAgents: readonly RoleAgent[] | undefined,
): ProviderModelChoice {
  const { providerId, models } = provider;
  const own = roleAgents?.find((agent) => agent.provider === providerId);
  const named =
    own?.model === undefined
      ? own && models[0]
      : (models.find(({ modelId }) => modelId === own.model) ??
        models.find(
          ({ modelId, resolvedModelId }) => modelId !== 'default' && resolvedModelId === own.model,
        ));
  const effort = named && offeredEffort(own?.effort, named.efforts);

  return {
    providerId,
    modelId: (named ?? models[0])?.modelId ?? '',
    ...(effort ? { effort } : {}),
  };
}

/** Revisit against the current catalogue, without choosing an arbitrary replacement model. */
export function restoreProviderDraft<Choice extends ProviderModelChoice>(
  choice: Choice,
  provider: StartProvider | undefined,
  defaultEffort: Choice['effort'],
): Choice {
  const model = provider?.models.find((candidate) => candidate.id === choice.modelId);

  return {
    ...choice,
    modelId: model?.id ?? '',
    effort: offeredEffort(choice.effort, model?.efforts ?? []) ?? defaultEffort,
  };
}
