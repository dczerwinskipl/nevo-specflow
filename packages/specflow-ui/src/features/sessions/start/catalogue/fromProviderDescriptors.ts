import type { ProviderDescriptor } from '@nevo/specflow-contracts/sessions';
import { message } from '../../../../i18n/message';
import { assessUnavailable } from './providerDiagnosis';
import type { StartCatalogue, StartMode, StartProvider } from './startCatalogue';

const safetyModeTitles = {
  'read-only': message('sessionStart.modes.readOnly'),
  'workspace-write': message('sessionStart.modes.workspaceWrite'),
  unrestricted: message('sessionStart.modes.unrestricted'),
} as const;

/**
 * The modes a Session can start in: the provider's own `providerModes` when it lists them (a mode
 * is selectable only when the provider reports it ready, does not deny authorization and its
 * engine safety mode is one the provider currently offers), else the engine's safety modes
 * under their generic names.
 */
function startModes(provider: ProviderDescriptor): StartMode[] {
  if (provider.providerModes) {
    return provider.providerModes.map((mode) => {
      const available =
        mode.readiness === 'ready' &&
        mode.authorized !== false &&
        provider.modes.includes(mode.mode);

      return {
        id: mode.modeId,
        title: mode.title,
        available,
        ...(mode.mode === 'unrestricted' ? { unrestricted: true } : {}),
        ...(!available && mode.reason ? { reason: mode.reason } : {}),
      };
    });
  }

  return provider.modes.map((mode) => ({
    id: mode,
    title: safetyModeTitles[mode],
    available: true,
    ...(mode === 'unrestricted' ? { unrestricted: true } : {}),
  }));
}

function startProvider(provider: ProviderDescriptor): StartProvider {
  const modes = startModes(provider);
  const { modelOverride, effortOverride } = provider.capabilities;
  const trimmed = provider.reason?.trim();
  const given = trimmed === '' ? undefined : trimmed;
  // Available means startable: a ready provider that can run no work mode cannot start a Session
  // (without modes of its own only the read-only safety mode is executable).
  const startable =
    provider.readiness === 'ready' &&
    (provider.providerModes
      ? modes.some((mode) => mode.available)
      : provider.modes.includes('read-only'));
  const noMode =
    provider.readiness === 'ready' && !startable
      ? (modes.find((mode) => !mode.available && mode.reason)?.reason ??
        message('sessionStart.provider.noMode'))
      : undefined;
  const hold = startable ? provider.startHeld : undefined;
  const assessment = startable ? undefined : assessUnavailable(provider, given, noMode);
  const overrides = provider.compatibility?.overrides;
  const overrideItems = [
    ...(overrides?.additionalBuiltinPlugins ?? []),
    ...(overrides?.ignoreUnknownFrames ?? []),
  ];
  const overrideNote =
    overrideItems.length > 0
      ? message('managedSession.compatibilityOverridesNote', { items: overrideItems.join(', ') })
      : undefined;
  // A caveat of an available provider (the mock provider's note or active local overrides).
  const caveat =
    startable && !hold
      ? (given ??
        overrideNote ??
        (provider.providerId === 'mock' ? message('managedSession.mockNote') : undefined))
      : undefined;

  return {
    id: provider.providerId,
    title: provider.title,
    icon: provider.providerId,
    available: startable && !hold,
    status:
      assessment?.status ??
      message(
        hold
          ? hold.cause === 'provider-limit'
            ? 'create.provider.limitReached'
            : 'create.provider.unavailableNow'
          : 'create.provider.available',
      ),
    ...(hold ? { held: hold.until === undefined ? {} : { until: hold.until } } : {}),
    ...(caveat ? { reason: caveat } : {}),
    ...(assessment?.undetermined ? { undetermined: true } : {}),
    ...(assessment?.diagnosis ? { diagnosis: assessment.diagnosis } : {}),
    // A provider that does not accept a model (or an effort) override has nothing to choose: the
    // Session starts at its default.
    models: modelOverride
      ? provider.models.map((model) => ({
          id: model.modelId,
          title: model.title,
          efforts: effortOverride ? model.efforts : [],
          modeIds: modes.map((mode) => mode.id),
        }))
      : [],
    modes,
    ...(provider.defaultModeId ? { defaultModeId: provider.defaultModeId } : {}),
  };
}

/** The managed Runtime's provider catalogue as the start model reads it. */
export function startCatalogueFromProviders(
  providers: readonly ProviderDescriptor[],
): StartCatalogue {
  return { demo: false, providers: providers.map(startProvider) };
}
