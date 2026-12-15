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
