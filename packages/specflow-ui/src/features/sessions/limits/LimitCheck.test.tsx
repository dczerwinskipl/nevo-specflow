// @vitest-environment jsdom
import { QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ProviderLimitCheck } from '@nevo/specflow-contracts/sessions';
import { createSpecFlowQueryClient } from '../../../app/queryClient';
import { LocalizationProvider, createSpecFlowI18n } from '../../../i18n';
import { startCatalogueFromProviders } from '../start/catalogue/fromProviderDescriptors';
import { managedProviders } from '../start/catalogue/providerDescriptors.stories-support';
import { AgentConfiguration } from '../start/fields/AgentConfiguration';
import { LimitCheck } from './LimitCheck';

afterEach(cleanup);

const until = '2099-01-01T10:00:00Z';
const button = (name: RegExp) => screen.queryByRole('button', { name });

function setup(answer: (action: 'check' | 'allow') => Promise<ProviderLimitCheck>) {
  const client = createSpecFlowQueryClient();
  const reread = vi.spyOn(client, 'invalidateQueries');
  const check = vi.fn((_provider: string, action: 'check' | 'allow') => answer(action));
  const onChecked = vi.fn();
  render(
    <LocalizationProvider instance={createSpecFlowI18n('en')}>
      <QueryClientProvider client={client}>
        <LimitCheck
          providerId="claude"
          name="Claude Code"
          limits={{ queryKey: [{}], read: vi.fn(), check, onChecked }}
        />
      </QueryClientProvider>
    </LocalizationProvider>,
  );
  fireEvent.click(button(/Check Claude Code limit/)!);

  return { check, onChecked, reread };
}

describe('the check of a limit that holds an agent', () => {
  it('reads the holds again after every answer', async () => {
    const { check, onChecked, reread } = setup(() => Promise.resolve({ state: 'clear' }));

    await waitFor(() => expect(onChecked).toHaveBeenCalledOnce());
    expect(check).toHaveBeenCalledWith('claude', 'check');
    expect(reread.mock.calls.map(([filters]) => filters?.queryKey?.[0])).toEqual([
      'session-provider-limits',
      'managed-session-providers',
      'workflow',
    ]);
  });

  it.each([
    ['on', 'Extra usage is on and may add cost.', true],
    ['unknown', "Can't tell whether you bought more usage.", true],
    ['off', 'The limit is still used up. No extra usage found.', false],
  ] as const)(
    'with extra usage %s says it and asks before it is used',
    async (extraUsage, line, asks) => {
      const { check } = setup((action) =>
        Promise.resolve(
          action === 'allow' ? { state: 'allowed', until } : { state: 'limit', extraUsage, until },
        ),
      );

      expect(await screen.findByText(line)).toBeTruthy();
      expect(check).toHaveBeenCalledTimes(1);
      expect(button(/Allow starts until/) !== null).toBe(asks);
      if (asks) {
        fireEvent.click(button(/Allow starts until/)!);
        await waitFor(() => expect(check).toHaveBeenLastCalledWith('claude', 'allow'));
      }
    },
  );

  it('offers no permission without a known end', async () => {
    setup(() => Promise.resolve({ state: 'limit', extraUsage: 'unknown' }));

    expect(await screen.findByText(/Can't tell/)).toBeTruthy();
    expect(button(/Allow starts/)).toBeNull();
  });

  it('says that it could not check when the request fails, and allows nothing', async () => {
    setup(() => Promise.reject(new Error('offline')));

    expect(await screen.findByText("Couldn't check the limit. Try again later.")).toBeTruthy();
    expect(button(/Allow starts/)).toBeNull();
    expect(button(/Check Claude Code limit/)).toHaveProperty('disabled', false);
  });

  it('stands under the picker only for an agent whose hold the caller may see', () => {
    const picker = (startHeld: { cause?: 'provider-limit'; until?: string }) => (
      <LocalizationProvider instance={createSpecFlowI18n('en')}>
        <QueryClientProvider client={createSpecFlowQueryClient()}>
          <AgentConfiguration
            catalogue={startCatalogueFromProviders(
              managedProviders.map((provider) =>
                provider.providerId === 'claude' ? { ...provider, startHeld } : provider,
              ),
            )}
            providerId="codex"
            labelledBy="agent"
            onSelect={() => undefined}
            limits={{
              queryKey: [{}],
              read: () => Promise.resolve({ items: [] }),
              check: () => Promise.resolve({ state: 'clear' }),
            }}
          />
        </QueryClientProvider>
      </LocalizationProvider>
    );
    const { rerender } = render(picker({ cause: 'provider-limit', until }));
    expect(screen.getAllByRole('button', { name: /Check .* limit/ })).toHaveLength(1);

    rerender(picker({}));
    expect(button(/Check .* limit/)).toBeNull();
  });
});
