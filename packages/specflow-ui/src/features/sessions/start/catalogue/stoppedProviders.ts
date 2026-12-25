import type { ProviderDescriptor } from '@nevo/specflow-contracts/sessions';

/**
 * The catalogue's providers with the stops the start's own check names: the check is read again while
 * the dialog is open, so its stops replace the ones the catalogue was read with. A hold the caller
 * may not see the reason of is only in the catalogue and stays. `stopped` absent: nothing checked yet.
 */
export function withStoppedProviders(
  providers: readonly ProviderDescriptor[],
  stopped:
    readonly { readonly provider: string; readonly until?: string | undefined }[] | undefined,
): ProviderDescriptor[] {
  return providers.map((provider) => {
    const { startHeld, ...rest } = provider;
    const stop = stopped?.find((entry) => entry.provider === provider.providerId);
    if (stop) {
      return {
        ...rest,
        startHeld: { cause: 'provider-limit', ...(stop.until ? { until: stop.until } : {}) },
      };
    }

    return stopped && startHeld?.cause ? rest : provider;
  });
}
