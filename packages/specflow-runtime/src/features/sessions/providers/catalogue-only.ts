import type { ProviderDescriptor } from '@nevo/specflow-contracts/sessions';
import { SessionError } from '../errors';
import type { SessionDriver } from './driver';

/** What a catalogue-only provider lists: its identity and the selections a Session may name. */
export type CatalogueOnlyFixture = Pick<
  ProviderDescriptor,
  'providerId' | 'title' | 'models' | 'modes'
> &
  Partial<Pick<ProviderDescriptor, 'capabilities' | 'defaultModeId' | 'providerModes'>>;

const REASON = 'This Runtime does not run provider processes, so no Turn can start.';

/**
 * A driver that lists a provider and accepts Session selections but never runs a Turn: it
 * never probes, spawns or touches the workspace. `executesTurns: false` makes the coordinator
 * refuse every start, response and cancel before they reach it.
 */
export function createCatalogueOnlyDriver(fixture: CatalogueOnlyFixture): SessionDriver {
  const describe = (): ProviderDescriptor => ({
    providerId: fixture.providerId,
    title: fixture.title,
    readiness: 'unavailable',
    reasonCode: 'PROVIDER_EXECUTION_DISABLED',
    reason: REASON,
    capabilities: fixture.capabilities ?? {
      questions: false,
      permissions: false,
      cancel: false,
      resume: false,
      modelOverride: fixture.models.length > 1,
      effortOverride: fixture.models.some((model) => model.efforts.length > 0),
    },
    models: fixture.models.map((model) => ({ ...model, efforts: [...model.efforts] })),
    modes: [...fixture.modes],
    ...(fixture.defaultModeId ? { defaultModeId: fixture.defaultModeId } : {}),
    ...(fixture.providerModes ? { providerModes: fixture.providerModes } : {}),
  });

  return {
    executesTurns: false,
    describe,
    validate(selection) {
      if (selection.providerId !== fixture.providerId) {
        throw new SessionError('PROVIDER_UNAVAILABLE', 'Provider is unavailable.');
      }

      if (!fixture.modes.includes(selection.mode)) {
        throw new SessionError('CAPABILITY_UNSUPPORTED', 'The provider does not offer this mode.');
      }

      const model = selection.modelId
        ? fixture.models.find((item) => item.modelId === selection.modelId)
        : undefined;
      if (selection.modelId && !model) {
        throw new SessionError('MODEL_UNSUPPORTED', 'Model is unavailable.');
      }

      if (selection.effort) {
        const efforts = model ? model.efforts : fixture.models.flatMap((item) => item.efforts);
        if (!efforts.includes(selection.effort)) {
          throw new SessionError('CAPABILITY_UNSUPPORTED', 'Effort selection is unsupported.');
        }
      }
    },
    start() {
      throw new SessionError('PROVIDER_UNAVAILABLE', REASON);
    },
  };
}
