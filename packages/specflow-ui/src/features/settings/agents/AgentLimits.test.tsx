// @vitest-environment jsdom
import { QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { createSpecFlowQueryClient } from '../../../app/queryClient';
import { LocalizationProvider, createSpecFlowI18n } from '../../../i18n';
import type { ProviderLimitsState } from '../../sessions';
import { providerLimitsScenario } from '../../sessions/limits/providerLimits.stories-support';
import { AgentLimits } from './AgentLimits';

afterEach(cleanup);

const until = '2099-01-01T10:00:00Z';

function show(
  scenario: Parameters<typeof providerLimitsScenario>[0],
  { held = false, allowed = false } = {},
) {
  const { items } = providerLimitsScenario(scenario);
  const limits: ProviderLimitsState = {
    status: 'ready',
    readings: new Map(items.map((item) => [item.providerId, item.limits])),
    allowed: new Map(allowed ? [['claude', { at: '2026-12-28T10:00:00.000Z', until }]] : []),
  };
  render(
    <LocalizationProvider instance={createSpecFlowI18n('en')}>
      <QueryClientProvider client={createSpecFlowQueryClient()}>
        <AgentLimits
          providerId="claude"
          name="Claude Code"
          limits={limits}
          held={held}
          source={{
            queryKey: [{}],
            read: () => Promise.resolve({ items }),
            check: () => Promise.resolve({ state: 'clear' }),
            withdraw: () => Promise.resolve(),
          }}
        />
      </QueryClientProvider>
    </LocalizationProvider>,
  );
}

const check = () => screen.queryByRole('button', { name: 'Check Claude Code limit' });

describe('the check of a limit in the settings of an agent', () => {
  it('is offered for a used-up limit and for one that holds starts', () => {
    show('claudeAtLimit');
    expect(check()).toBeTruthy();
    cleanup();

    show('typical', { held: true });
    expect(check()).toBeTruthy();
    cleanup();

    show('typical');
    expect(check()).toBeNull();
  });

  // Also where the reading shows room: the limit that stopped the agent need not be in it.
  it.each(['claudeAtLimit', 'typical'] as const)(
    'gives way to the permission, which can be withdrawn (%s)',
    (scenario) => {
      show(scenario, { allowed: true });
      expect(screen.getByText(/^Used anyway until /)).toBeTruthy();
      expect(screen.getByText('For the whole account, not one Session.')).toBeTruthy();
      expect(screen.getByRole('button', { name: 'Withdraw' })).toBeTruthy();
      expect(check()).toBeNull();
    },
  );

  it('comes back when a new stop holds starts again', () => {
    show('claudeAtLimit', { allowed: true, held: true });
    expect(check()).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Withdraw' })).toBeNull();
  });
});
