// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { LocalizationProvider, createSpecFlowI18n } from '../../../../i18n';
import { startCatalogueFromProviders } from '../../../sessions';
import { managedProviders } from '../../../sessions/start/catalogue/providerDescriptors.stories-support';
import { AgentEntryUnavailable } from './AgentEntryUnavailable';

afterEach(cleanup);

function shown(startHeld: { cause?: 'provider-limit'; until?: string }) {
  const catalogue = startCatalogueFromProviders(
    managedProviders.map((provider) => ({ ...provider, startHeld })),
  );
  render(
    <LocalizationProvider instance={createSpecFlowI18n('en')}>
      <AgentEntryUnavailable
        agents={{ status: 'ready', catalogue } as never}
        refreshing={false}
        onRefresh={() => undefined}
        focusFallback={() => null}
      />
    </LocalizationProvider>,
  );

  return screen.getByRole('status').textContent;
}

describe('AgentEntryUnavailable', () => {
  it('says when the first held agent can start again, with nothing to fix', () => {
    const text = shown({ cause: 'provider-limit', until: '2099-01-01T10:00:00Z' });

    expect(text).toContain('start blocked by limit');
    expect(text).toMatch(/resets /);
    expect(screen.queryByRole('button', { name: 'How to fix' })).toBeNull();
    // The Agent section below checks the limit itself.
    expect(screen.queryByRole('button', { name: 'Check again' })).toBeNull();
  });

  it('names no limit when the Runtime tells no cause', () => {
    const text = shown({});

    expect(text).toContain('unavailable now');
    expect(text).not.toMatch(/limit|resets/);
    expect(screen.getByRole('button', { name: 'Check again' })).toBeTruthy();
  });
});
