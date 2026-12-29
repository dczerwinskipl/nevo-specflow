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

describe('the permission to use an agent despite its limit', () => {
  const allowed = { at: '2026-12-28T10:00:00.000Z', until };

  /** `withdrawn`: the limits that are read again have no permission any more. */
  function shown(withdraw: () => Promise<void>, withdrawn: boolean) {
    const request = vi.fn((_provider: string, _allowedAt: string) => withdraw());
    const client = createSpecFlowQueryClient();
    const row = (permission: typeof allowed | undefined) => (
      <LocalizationProvider instance={createSpecFlowI18n('en')}>
        <QueryClientProvider client={client}>
          <LimitCheck
            providerId="claude"
            name="Claude Code"
            allowed={permission}
            limits={{
              queryKey: [{}],
              read: vi.fn(),
              check: vi.fn(),
              withdraw: request,
              onChecked: () => rerender(row(withdrawn ? undefined : allowed)),
            }}
          />
        </QueryClientProvider>
      </LocalizationProvider>
    );
    const { rerender } = render(row(allowed));

    return request;
  }

  it('is withdrawn by the name it was read under, and the check comes back with the focus', async () => {
    const request = shown(() => Promise.resolve(), true);
    button(/^Withdraw$/)!.focus();
    fireEvent.click(button(/^Withdraw$/)!);

    await waitFor(() => expect(button(/Check Claude Code limit/)).toBeTruthy());
    expect(request.mock.calls).toEqual([['claude', allowed.at]]);
    expect(screen.queryByText(/Used anyway/)).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(button(/Check Claude Code limit/)));
  });

  it('stays, and says so, when it could not be withdrawn', async () => {
    shown(() => Promise.reject(new Error('offline')), false);
    fireEvent.click(button(/^Withdraw$/)!);

    expect(await screen.findByText("Couldn't withdraw it. Try again.")).toBeTruthy();
    expect(screen.getByText(/^Used anyway until /)).toBeTruthy();
    expect(button(/^Withdraw$/)).toHaveProperty('disabled', false);
  });

  it('is not withdrawn by the second click of the one that gave it', () => {
    const request = shown(() => Promise.resolve(), true);
    fireEvent.click(button(/^Withdraw$/)!, { detail: 2 });
    expect(request).not.toHaveBeenCalled();
  });
});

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
    ['off', 'Limit still used up. No extra usage found.', false],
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
      // One button: the check gives way to the one that may cost money.
      expect(button(/Check Claude Code limit/) === null).toBe(asks);
      expect(button(/Use anyway until/) !== null).toBe(asks);
      expect(screen.queryByText('For the whole account, not one Session.') !== null).toBe(asks);
      if (asks) {
        fireEvent.click(button(/Use anyway until/)!);
        await waitFor(() => expect(check).toHaveBeenLastCalledWith('claude', 'allow'));
      }
    },
  );

  it.each([
    ['refused', () => Promise.resolve({ state: 'limit', extraUsage: 'on', until } as const)],
    ['failed', () => Promise.reject(new Error('offline'))],
  ])('offers the check again when the permission was %s', async (_how, allow) => {
    const { check } = setup((action) =>
      action === 'allow'
        ? allow()
        : Promise.resolve({ state: 'limit', extraUsage: 'on', until } as const),
    );
    fireEvent.click(await screen.findByRole('button', { name: /Use anyway/ }));

    await waitFor(() => expect(button(/Check Claude Code limit/)).toBeTruthy());
    expect(check).toHaveBeenCalledTimes(2);
    expect(button(/Use anyway/)).toBeNull();
  });

  it('takes no second press for a permission: the focus goes to the result', async () => {
    const { check } = setup(() => Promise.resolve({ state: 'limit', extraUsage: 'on', until }));

    const line = await screen.findByText('Extra usage is on and may add cost.');
    await waitFor(() => expect(document.activeElement).toBe(line));
    fireEvent.click(button(/Use anyway/)!, { detail: 2 });
    expect(check).toHaveBeenCalledTimes(1);
  });

  it('offers no permission without a known end', async () => {
    setup(() => Promise.resolve({ state: 'limit', extraUsage: 'unknown' }));

    expect(await screen.findByText(/Can't tell/)).toBeTruthy();
    expect(button(/Use anyway/)).toBeNull();
  });

  it('says that it could not check when the request fails, and allows nothing', async () => {
    setup(() => Promise.reject(new Error('offline')));

    expect(await screen.findByText("Couldn't check the limit. Try again later.")).toBeTruthy();
    expect(button(/Use anyway/)).toBeNull();
    expect(button(/Check Claude Code limit/)).toHaveProperty('disabled', false);
  });

  it('stands under the picker only for an agent whose hold the caller may see, and names it', async () => {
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
              check: () => Promise.resolve({ state: 'limit', extraUsage: 'on', until }),
            }}
          />
        </QueryClientProvider>
      </LocalizationProvider>
    );
    const { rerender } = render(picker({ cause: 'provider-limit', until }));
    fireEvent.click(screen.getByRole('button', { name: /Check .* limit/ }));
    expect(await screen.findByRole('button', { name: /^Use Claude.* anyway until/ })).toBeTruthy();

    rerender(picker({}));
    expect(button(/Check .* limit|anyway/)).toBeNull();
  });
});
