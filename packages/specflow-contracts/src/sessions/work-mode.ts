import type { ProviderDescriptor } from './commands';
import type { SessionMode } from './model';

/** Modes accepted when a provider's recommended default is unavailable. */
const PREFERRED_WORK_MODES = ['auto', 'acceptEdits'] as const;

/**
 * The provider mode a fresh agent Session runs `model` in: the provider's recommended default
 * when ready, authorized and compatible, else the established low-friction modes. The Runtime
 * starts the Session in this mode, and the Create form names it before the Session exists.
 */
export function workModeFor(
  provider:
    | (Pick<ProviderDescriptor, 'providerModes'> &
        Partial<Pick<ProviderDescriptor, 'defaultModeId'>>)
    | undefined,
  model: string,
):
  | {
      readonly providerModeId: string;
      readonly title: string;
      readonly mode: SessionMode;
    }
  | undefined {
  if (provider?.defaultModeId) {
    const configured = provider.providerModes?.find(
      (candidate) => candidate.modeId === provider.defaultModeId,
    );
    // A configured default is policy. Surface it even when it is unavailable so admission can
    // refuse clearly; silently falling back would defeat the owner's override.

    if (
      configured?.modeId === 'auto' &&
      configured.modelIds &&
      !configured.modelIds.includes(model)
    ) {
      // Claude Auto is the product default only for models the installed CLI reports as
      // compatible. Keep the established Accept Edits fallback for remaining models.
      const acceptEdits = provider.providerModes?.find(
        (candidate) =>
          candidate.modeId === 'acceptEdits' &&
          candidate.mode === 'workspace-write' &&
          candidate.readiness === 'ready' &&
          candidate.authorized !== false &&
          (candidate.modelIds === undefined || candidate.modelIds.includes(model)),
      );
      if (acceptEdits) {
        return {
          providerModeId: acceptEdits.modeId,
          title: acceptEdits.title,
          mode: acceptEdits.mode,
        };
      }
    }

    return configured
      ? {
          providerModeId: configured.modeId,
          title: configured.title,
          mode: configured.mode,
        }
      : undefined;
  }

  const candidates = [...PREFERRED_WORK_MODES];
  for (const id of candidates) {
    const mode = provider?.providerModes?.find(
      (candidate) =>
        candidate.modeId === id &&
        candidate.mode === 'workspace-write' &&
        candidate.readiness === 'ready' &&
        candidate.authorized !== false &&
        (candidate.modelIds === undefined || candidate.modelIds.includes(model)),
    );
    if (mode) {
      return {
        providerModeId: mode.modeId,
        title: mode.title,
        mode: mode.mode,
      };
    }
  }

  return undefined;
}
