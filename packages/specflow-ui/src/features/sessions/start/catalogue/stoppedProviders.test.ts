import { describe, expect, it } from 'vitest';
import type { ProviderDescriptor } from '@nevo/specflow-contracts/sessions';
import { providerDescriptor } from './startCatalogue.stories-support';
import { withStoppedProviders } from './stoppedProviders';

const until = '2026-12-24T14:20:00.000Z';
const holds = (
  startHeld: ProviderDescriptor['startHeld'],
  stopped: Parameters<typeof withStoppedProviders>[1],
) =>
  withStoppedProviders([providerDescriptor({ providerId: 'claude', startHeld })], stopped)[0]!
    .startHeld;

describe('withStoppedProviders', () => {
  it('takes the stops of the newer check instead of the catalogue it was read with', () => {
    expect(holds(undefined, [{ provider: 'claude', until }])).toEqual({
      cause: 'provider-limit',
      until,
    });
    expect(holds({ cause: 'provider-limit', until }, [])).toBeUndefined();
    expect(holds({ cause: 'provider-limit', until }, [{ provider: 'claude' }])).toEqual({
      cause: 'provider-limit',
    });
  });

  it('keeps what the catalogue says before a check, and a hold without a named cause', () => {
    expect(holds({ cause: 'provider-limit', until }, undefined)).toEqual({
      cause: 'provider-limit',
      until,
    });
    expect(holds({}, [])).toEqual({});
  });
});
