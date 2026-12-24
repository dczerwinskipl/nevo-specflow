import { message } from '../../../../i18n/message';
import type { StartCatalogue } from './startCatalogue';

/**
 * The catalogue with the providers their own limit stopped: listed, but no agent to start until the
 * limit resets. A provider that is unavailable for another reason keeps that one.
 */
export function withStoppedProviders(
  catalogue: StartCatalogue,
  stopped: readonly { readonly provider: string; readonly until?: string | undefined }[],
  /** When the limit resets, in words. */
  resetText: (until: string | undefined) => string | undefined,
): StartCatalogue {
  return {
    ...catalogue,
    providers: catalogue.providers.map((provider) => {
      const stop = stopped.find((entry) => entry.provider === provider.id);
      if (!stop || !provider.available) {
        return provider;
      }

      const detail = resetText(stop.until);

      return {
        ...provider,
        available: false,
        status: message('create.provider.limitReached'),
        diagnosis: { ...(detail ? { detail } : {}), fixes: [] },
      };
    }),
  };
}
