// @vitest-environment jsdom
import type { ReactNode } from 'react';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ProviderLimits } from '@nevo/specflow-contracts/sessions';
import { ApiError } from '../../../../api';
import { LocalizationProvider, createSpecFlowI18n } from '../../../../i18n';
import { managedProviders } from '../catalogue/providerDescriptors.stories-support';
import { startCatalogueFromProviders } from '../catalogue/fromProviderDescriptors';
import type { StartCatalogue } from '../catalogue/startCatalogue';
import {
  providerLimitsScenario,
  providerLimitsSource,
} from '../../limits/providerLimits.stories-support';
import type { ProviderLimitsSource } from '../../limits/useProviderLimits';
import { AgentConfiguration as AgentPicker } from './AgentConfiguration';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const catalogue = startCatalogueFromProviders(managedProviders);

function wrap(children: ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });

  return (
    <LocalizationProvider instance={createSpecFlowI18n('en')}>
      <QueryClientProvider client={client}>
        <h2 id="agent">Agent</h2>
        {children}
      </QueryClientProvider>
    </LocalizationProvider>
  );
}

function renderPicker(
  limits: ProviderLimitsSource | undefined,
  options: { catalogue?: StartCatalogue; onSelect?: (providerId: string) => void } = {},
) {
  return render(
    wrap(
      <AgentPicker
        catalogue={options.catalogue ?? catalogue}
        providerId="claude"
        labelledBy="agent"
        onSelect={options.onSelect ?? (() => undefined)}
        limits={limits}
      />,
    ),
  );
}

async function renderScenario(
  scenario: Parameters<typeof providerLimitsScenario>[0],
  options?: Parameters<typeof renderPicker>[1],
) {
  const view = renderPicker(providerLimitsSource(providerLimitsScenario(scenario)), options);
  // The tiles render at once; the limits join them when the read answers.
  await screen.findAllByText('5 h');

  return view;
}

const tile = (name: string) => screen.getByRole('radio', { name }).closest('label')!;

/** The text the radio is described by, in the order of its `aria-describedby`. */
function description(name: string) {
  return (screen.getByRole('radio', { name }).getAttribute('aria-describedby') ?? '')
    .split(' ')
    .map((id) => document.getElementById(id)?.textContent ?? '')
    .join(' | ');
}

describe('AgentPicker limits', () => {
  it('shows each available agent the most used window per length, short labels and percent', async () => {
    await renderScenario('typical');

    const claude = within(tile('Claude'));
    expect(claude.getByText('5 h')).toBeTruthy();
    expect(claude.getByText('48%')).toBeTruthy();
    expect(claude.getByText('7 d')).toBeTruthy();
    expect(claude.getByText('63%')).toBeTruthy();
    // Below 90% no reset time; the status stays the agent's own.
    expect(tile('Claude').textContent).not.toMatch(/\d{2}:\d{2}/);
    expect(claude.getByText('Available')).toBeTruthy();

    // Antigravity: the most used group per length, always named by its group.
    const antigravity = within(tile('Antigravity'));
    expect(antigravity.getAllByText('Gemini Models')).toHaveLength(1);
    expect(antigravity.getByText('5 h')).toBeTruthy();
    expect(antigravity.getByText('45%')).toBeTruthy();
    expect(antigravity.getByText('7 d')).toBeTruthy();
    expect(antigravity.queryByText(/Claude and GPT/)).toBeNull();
    expect(description('Antigravity')).toContain('Limit Gemini Models, 5 hours: 45% used.');
  });

  it('shows the reset time from 90% and never blocks an exhausted agent', async () => {
    const onSelect = vi.fn<(providerId: string) => void>();
    await renderScenario('nearAndAtLimit', { onSelect });

    const codexWindow = tile('Codex').querySelector('[data-limit-window="codex-5h"]')!;
    expect(
      within(codexWindow as HTMLElement)
        .getByText('100%')
        .closest('.text-content-primary')?.className,
    ).toContain('text-content-primary');
    // The reset time sits on the percent line.
    expect(codexWindow.textContent).toMatch(/\d{2}:\d{2}.*100%/);
    expect(tile('Codex').querySelector('[data-limit-window="codex-7d"]')?.textContent).not.toMatch(
      /\d{2}:\d{2}/,
    );
    expect(
      within(tile('Codex')).getByText('71%').closest('.text-content-primary')?.className,
    ).toContain('text-content-primary');

    const codex = screen.getByRole('radio', { name: 'Codex' });
    expect((codex as HTMLInputElement).disabled).toBe(false);
    expect(within(tile('Codex')).getByText('Limit 100%')).toBeTruthy();
    fireEvent.click(codex);
    expect(onSelect).toHaveBeenCalledWith('codex');
  });

  it('renders only actual windows, including reported zero and mixed model groups', async () => {
    const reading = providerLimitsScenario('typical');
    for (const item of reading.items) {
      if (item.limits.status !== 'available') {
        continue;
      }

      if (item.providerId === 'claude') {
        item.limits.value.windows = item.limits.value.windows.filter(
          (window) => window.windowSeconds === 604800,
        );
      }

      if (item.providerId === 'codex') {
        item.limits.value.windows.push({
          windowId: 'codex-hour',
          scope: 'account',
          unit: 'percent',
          used: '0',
          windowSeconds: 3600,
        });
      }

      if (item.providerId === 'antigravity') {
        item.limits.value.windows = item.limits.value.windows.map((window) => ({
          ...window,
          modelGroup:
            window.windowSeconds === 604800 ? 'Independent weekly group' : window.modelGroup,
        }));
      }
    }

    renderPicker(providerLimitsSource(reading));
    await screen.findByText('0%');
    expect(tile('Claude').querySelectorAll('[data-limit-window]')).toHaveLength(1);
    expect(tile('Claude').querySelector('[data-agent-limit-duration="18000"]')).toBeNull();
    expect(tile('Codex').querySelectorAll('[data-limit-window]')).toHaveLength(3);
    expect(within(tile('Codex')).getByText('0%')).toBeDefined();
    expect(within(tile('Antigravity')).getByText('Gemini Models · 5 h')).toBeDefined();
    expect(within(tile('Antigravity')).getByText('Independent weekly group · 7 d')).toBeDefined();
    expect(description('Antigravity')).toContain('Independent weekly group');
  });

  it('describes the radio by its status and one sentence per window', async () => {
    await renderScenario('nearAndAtLimit');

    const [status, limits] = description('Claude').split(' | ');
    expect(status).toBe('Available');
    expect(limits).toMatch(/^Limit 5 hours: 48% used\. Limit 7 days: 93% used, resets \S+ .+\.$/);
  });

  it('marks each stale window visibly and describes its own stale value', async () => {
    await renderScenario('staleAll');
    // The word once, then the mark alone on the other stale window.
    expect(within(tile('Claude')).getAllByText('Stale')).toHaveLength(1);
    expect(tile('Claude').querySelectorAll('[data-stale-scope="window"] svg')).toHaveLength(2);
    expect(tile('Claude').querySelectorAll('[data-stale-scope="window"]')).toHaveLength(2);

    expect(description('Claude')).toContain('Limit 5 hours: 48% used, out of date.');
    expect(within(tile('Codex')).queryByText('Stale')).toBeNull();

    cleanup();
    await renderScenario('stalePartial');
    const codexFive = tile('Codex').querySelector<HTMLElement>('[data-limit-window="codex-5h"]')!;
    const codexWeek = tile('Codex').querySelector<HTMLElement>('[data-limit-window="codex-7d"]')!;
    expect(within(tile('Codex')).getAllByText('Stale')).toHaveLength(1);
    expect(codexFive.querySelector('[data-stale-scope="window"]')?.textContent).toBe('Stale');
    expect(within(codexWeek).queryByText('Stale')).toBeNull();
    // A reset time that has passed is not shown as when the window resets.
    expect(codexFive.textContent).not.toMatch(/\d{2}:\d{2}/);
    expect(description('Codex')).toContain('Limit 5 hours: 96% used, out of date.');
  });

  it('shows nothing for no permission, no data, an unsupported provider or an unavailable agent', async () => {
    renderPicker(providerLimitsSource(providerLimitsScenario('hidden')));
    await act(() => Promise.resolve());
    expect(document.querySelector('[data-limit-window]')).toBeNull();
    expect(description('Claude')).toBe('Available');

    cleanup();
    await renderScenario('typical', {
      catalogue: {
        ...catalogue,
        providers: catalogue.providers.map((provider) =>
          provider.id === 'codex' ? { ...provider, available: false } : provider,
        ),
      },
    });
    expect(tile('Codex').querySelector('[data-limit-window]')).toBeNull();
  });

  it('keeps the same named header while account limits arrive, without a trailing check slot', async () => {
    renderPicker(undefined);
    const header = tile('Claude')
      .querySelector('[data-choice-header]')
      ?.innerHTML.replace(/id="[^"]+"/g, '');
    expect(header).toBeTruthy();
    expect(tile('Claude').querySelector('label > span[aria-hidden=true]')).toBeNull();
    cleanup();
    await renderScenario('typical');
    expect(
      tile('Claude')
        .querySelector('[data-choice-header]')
        ?.innerHTML.replace(/id="[^"]+"/g, ''),
    ).toBe(header);
    expect(tile('Claude').querySelector('[data-limit-window]')).toBeTruthy();
  });

  it('reads the limits again every minute while shown, and stops once unmounted', async () => {
    vi.useFakeTimers();
    const read = vi.fn<() => Promise<ProviderLimits>>(() =>
      Promise.resolve(providerLimitsScenario('typical')),
    );
    const view = renderPicker({ queryKey: ['refetch'], read });
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(read).toHaveBeenCalledTimes(1);

    await act(() => vi.advanceTimersByTimeAsync(60_000));
    expect(read).toHaveBeenCalledTimes(2);

    view.unmount();
    await act(() => vi.advanceTimersByTimeAsync(180_000));
    expect(read).toHaveBeenCalledTimes(2);
  });

  /** The typical readings, each fresh until `staleAt` (5 minutes from now). */
  function freshUntilFiveMinutes(): ProviderLimits {
    const staleAt = new Date(Date.now() + 5 * 60_000).toISOString();

    return {
      items: providerLimitsScenario('typical').items.map((item) => ({
        ...item,
        limits: { ...item.limits, staleAt },
      })),
    };
  }

  const failure = (kind: 'network' | 'forbidden') =>
    new ApiError({ kind, operation: 'sessions', outcome: 'not-applied', retryable: true });

  it('marks the kept values stale once their staleAt passes while the reads keep failing', async () => {
    vi.useFakeTimers();
    const first = freshUntilFiveMinutes();
    const read = vi
      .fn<() => Promise<ProviderLimits>>()
      .mockResolvedValueOnce(first)
      .mockRejectedValue(failure('network'));
    renderPicker({ queryKey: ['stale-after'], read });
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(within(tile('Claude')).getByText('48%')).toBeTruthy();
    expect(within(tile('Claude')).queryByText('Stale')).toBeNull();

    await act(() => vi.advanceTimersByTimeAsync(6 * 60_000));
    expect(read.mock.calls.length).toBeGreaterThan(2);
    // Still the last values, now marked: never shown as current after their staleAt.
    expect(within(tile('Claude')).getByText('48%')).toBeTruthy();
    // The word once, then the mark alone on the other stale window.
    expect(within(tile('Claude')).getAllByText('Stale')).toHaveLength(1);
    expect(tile('Claude').querySelectorAll('[data-stale-scope="window"] svg')).toHaveLength(2);
    expect(description('Claude')).toContain('48% used, out of date.');
  });

  it('shows nothing read before once a read is refused', async () => {
    vi.useFakeTimers();
    const read = vi
      .fn<() => Promise<ProviderLimits>>()
      .mockResolvedValueOnce(freshUntilFiveMinutes())
      .mockRejectedValue(failure('forbidden'));
    renderPicker({ queryKey: ['denied'], read });
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(document.querySelector('[data-limit-window]')).not.toBeNull();

    await act(() => vi.advanceTimersByTimeAsync(61_000));
    expect(read).toHaveBeenCalledTimes(2);
    expect(document.querySelector('[data-limit-window]')).toBeNull();
    expect(description('Claude')).toBe('Available');
  });
});
