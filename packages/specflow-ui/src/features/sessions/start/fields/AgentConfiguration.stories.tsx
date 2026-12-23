import { useId, useMemo, useState } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, userEvent, waitFor, within } from 'storybook/test';
import { withLocale } from '../../../../i18n/StoryLocalization';
import { browserPage } from '../../../../test-support/browserPage';
import { settleViewport } from '../../../../test-support/viewportSettle.stories-support';
import { startCatalogueFromProviders } from '../catalogue/fromProviderDescriptors';
import {
  managedProviders,
  antigravityTurnedOff,
} from '../catalogue/providerDescriptors.stories-support';
import {
  providerLimitsScenario,
  providerLimitsSource,
} from '../../limits/providerLimits.stories-support';
import { AgentConfiguration } from './AgentConfiguration';
import { Button } from '@nevo/ui';

function Configuration({
  initialProvider,
  initialModel,
  unavailable,
  uneven,
}: {
  initialProvider: string;
  initialModel: string;
  unavailable: boolean;
  uneven: boolean;
}) {
  const [client] = useState(
    () => new QueryClient({ defaultOptions: { queries: { retry: false } } }),
  );
  const [choice, setChoice] = useState<{ providerId: string; modelId: string; effort?: string }>({
    providerId: initialProvider,
    modelId: initialModel,
  });
  const catalogue = useMemo(
    () =>
      startCatalogueFromProviders(
        managedProviders.map((provider) =>
          unavailable && provider.providerId === 'antigravity' ? antigravityTurnedOff : provider,
        ),
      ),
    [unavailable],
  );
  const source = useMemo(() => {
    const reading = providerLimitsScenario('nearAndAtLimit');
    if (uneven) {
      for (const item of reading.items) {
        if (item.limits.status !== 'available') {
          continue;
        }

        item.limits.freshness = 'stale';

        if (item.providerId === 'claude') {
          item.limits.value.windows = item.limits.value.windows
            .filter((window) => window.windowSeconds === 604800)
            .map((window) => ({ ...window, resetsAt: undefined }));
        }

        if (item.providerId === 'antigravity') {
          item.limits.value.windows = item.limits.value.windows.map((window) => ({
            ...window,
            modelGroup:
              window.windowSeconds === 604800
                ? 'Claude and GPT Models — Extended context and reasoning'
                : 'Gemini Models — Extended context and reasoning',
          }));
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
      }
    }

    return providerLimitsSource(reading);
  }, [uneven]);
  const id = useId();
  const provider = catalogue.providers.find((item) => item.id === choice.providerId)!;

  return (
    <QueryClientProvider client={client}>
      <div className="min-h-dvh bg-surface-workspace p-4 text-content-primary">
        <div className="mx-auto grid max-w-240 gap-3">
          <h1 className="text-title-lg">Konfiguracja agenta</h1>
          <h2 id={id} className="text-label-md">
            Agent
          </h2>
          <AgentConfiguration
            catalogue={catalogue}
            providerId={choice.providerId}
            labelledBy={id}
            limits={source}
            onSelect={(providerId) =>
              setChoice({
                providerId,
                modelId:
                  catalogue.providers.find((item) => item.id === providerId)?.models[0]?.id ?? '',
              })
            }
            settings={{
              models: provider.models,
              modelId: choice.modelId,
              effort: choice.effort,
              onModelChange: (modelId) =>
                setChoice((previous) => ({ ...previous, modelId, effort: undefined })),
              onEffortChange: (effort) => setChoice((previous) => ({ ...previous, effort })),
            }}
          />
        </div>
      </div>
    </QueryClientProvider>
  );
}

const meta = {
  title: 'SpecFlow/Components/AgentConfiguration',
  component: Configuration,
  decorators: [withLocale('pl')],
  parameters: { layout: 'fullscreen' },
  args: {
    initialProvider: 'claude',
    initialModel: 'claude-sonnet',
    unavailable: false,
    uneven: false,
  },
} satisfies Meta<typeof Configuration>;
export default meta;
type Story = StoryObj<typeof meta>;
export const Default: Story = {};
export const Unavailable: Story = { args: { unavailable: true } };
export const UnevenQuotaWindows: Story = { args: { uneven: true } };

/** Controlled catalogue refresh; this test control is outside the product configuration. */
function AvailabilityRefreshFixture(args: Parameters<typeof Configuration>[0]) {
  const [unavailable, setUnavailable] = useState(false);

  return (
    <>
      <Button
        type="button"
        variant="secondary"
        data-availability-refresh=""
        onClick={() => setUnavailable((previous) => !previous)}
      >
        Refresh unselected provider
      </Button>
      <Configuration {...args} unavailable={unavailable} />
    </>
  );
}

export const AvailabilityRefreshKeepsDecision: Story = {
  tags: ['contract'],
  render: (args) => <AvailabilityRefreshFixture {...args} />,
  play: async ({ canvas }) => {
    const original = { width: window.innerWidth, height: window.innerHeight };
    const refresh = canvas.getByRole('button', { name: 'Refresh unselected provider' });
    const settle = async () => {
      await Promise.all(
        document
          .getAnimations()
          .filter((animation) => animation.effect?.getTiming().iterations !== Infinity)
          .map((animation) => animation.finished.catch(() => undefined)),
      );
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    };

    try {
      for (const width of [960, 620]) {
        await settleViewport(width, 900);
        await canvas.findByText('48%');
        await document.fonts.ready;
        const selected = canvas.getByRole('radio', { name: 'Claude' });
        const other = canvas.getByRole('radio', { name: 'Antigravity' });
        const model = within(selected.closest<HTMLElement>('[data-choice-card]')!).getAllByRole(
          'button',
        )[0]!;
        await userEvent.click(model);
        await waitFor(() => expect(within(document.body).getByRole('menu')).toBeVisible());
        await settle();
        const before = model.getBoundingClientRect();
        const picker = selected.closest<HTMLElement>('[data-agent-picker-layout]')!;
        const layout = picker.dataset.agentPickerLayout;
        for (const unavailable of [true, false]) {
          // A background catalogue result does not click outside/close the active model menu.
          refresh.click();
          await waitFor(() =>
            unavailable ? expect(other).toBeDisabled() : expect(other).toBeEnabled(),
          );
          await settle();
          await expect(model.isConnected).toBe(true);
          await expect(model.getBoundingClientRect().x).toBe(before.x);
          await expect(model.getBoundingClientRect().y).toBe(before.y);
          await expect(picker.dataset.agentPickerLayout).toBe(layout);
          await expect(selected).toBeChecked();
          await expect(within(document.body).getByRole('menu')).toBeVisible();
        }

        await userEvent.keyboard('{Escape}');
        await expect(model).toHaveFocus();
      }
    } finally {
      await userEvent.keyboard('{Escape}');
      await settleViewport(original.width, original.height);
    }
  },
};
export const AvailabilityRefreshEnglish: Story = {
  ...AvailabilityRefreshKeepsDecision,
  tags: ['contract'],
  play: AvailabilityRefreshKeepsDecision.play,
  decorators: [withLocale('en')],
};
export const ResponsiveRowsAndLocalQuota: Story = {
  tags: ['contract'],
  args: { uneven: true },
  play: async ({ canvas }) => {
    const original = { width: window.innerWidth, height: window.innerHeight };
    try {
      for (const width of [1440, 844, 700, 390, 320]) {
        await settleViewport(width, 900);
        await canvas.findByText('0%');
        const group = canvas.getByRole('radiogroup');
        const picker = group.parentElement!;
        await waitFor(() =>
          expect(picker.getAttribute('data-agent-picker-layout')).toBe(
            width >= 844 ? 'beside' : width === 700 ? 'rows' : 'cards',
          ),
        );
        const cards = canvas
          .getAllByRole('radio')
          .map((radio) => radio.closest<HTMLElement>('[data-choice-card]')!);
        for (const card of cards) {
          const label = card.querySelector('label')!;
          const title = label.querySelector<HTMLElement>('[id$="-title"]')!;
          const status = label.querySelector<HTMLElement>('[id$="-description"]')!;
          await expect(
            status.getBoundingClientRect().left - title.getBoundingClientRect().right,
          ).toBeGreaterThanOrEqual(11);
          await expect(card.getBoundingClientRect().right).toBeLessThanOrEqual(window.innerWidth);
        }

        await expect(cards[0]!.querySelectorAll('[data-limit-window]')).toHaveLength(1);
        await expect(cards[1]!.querySelectorAll('[data-limit-window]')).toHaveLength(3);
        await expect(cards[2]!.querySelectorAll('[data-limit-window]')).toHaveLength(2);
        const short = cards[0]!.querySelector<HTMLElement>('[data-agent-limit-name]')!;
        const value = cards[0]!.querySelector<HTMLElement>('[data-agent-limit-percent]')!;
        const textBottom = (element: HTMLElement) => {
          const text = document.createRange();
          text.selectNodeContents(element);

          return text.getBoundingClientRect().bottom;
        };

        await expect(Math.abs(textBottom(short) - textBottom(value))).toBeLessThanOrEqual(1);
        const model = canvas.getByRole('button', { name: 'Wybrany model: Claude Sonnet' });
        await userEvent.click(model);
        await waitFor(() => expect(within(document.body).getByRole('menu')).toBeVisible());
        await userEvent.keyboard('{Escape}');
        await expect(model).toHaveFocus();
        await expect(canvas.getByRole('radio', { name: 'Claude' })).toBeChecked();
      }
    } finally {
      await settleViewport(original.width, original.height);
    }
  },
};
export const KeyboardAndShortViewport: Story = {
  tags: ['contract'],
  args: { initialProvider: 'antigravity', initialModel: 'agy-3' },
  play: async ({ canvas }) => {
    const original = { width: window.innerWidth, height: window.innerHeight };
    let resized = false;
    try {
      await browserPage();
      await settleViewport(844, 390);
      resized = true;
    } catch {
      /* The browser toolbar owns size outside the test runner. */
    }

    try {
      const provider = canvas.getByRole('radio', { name: 'Antigravity' });
      const selectedCard = provider.closest<HTMLElement>('[data-choice-card]')!;
      const model = await within(selectedCard).findByRole('button', {
        name: 'Wybrany model: Gemini 2 Pro',
      });
      await expect(model.closest('label')).toBeNull();
      const cards = canvas
        .getAllByRole('radio')
        .map((radio) => radio.closest<HTMLElement>('[data-choice-card]')!);
      for (const card of cards) {
        await expect(
          card.querySelector('label')!.getBoundingClientRect().height,
        ).toBeGreaterThanOrEqual(44);
      }

      for (let index = 1; index < cards.length; index += 1) {
        // Side by side at one height on a landscape tablet.
        await expect(cards[index]!.getBoundingClientRect().left).toBeGreaterThanOrEqual(
          cards[index - 1]!.getBoundingClientRect().right,
        );
        await expect(cards[index]!.getBoundingClientRect().height).toBeCloseTo(
          cards[0]!.getBoundingClientRect().height,
          0,
        );
      }

      await userEvent.click(model);
      const menu = await within(document.body).findByRole('menu', { name: 'Model' });
      await expect(within(menu).queryByRole('textbox')).toBeNull();
      await expect(within(menu).getAllByRole('menuitemradio')).toHaveLength(13);
      await userEvent.keyboard('Gemini 4');
      await expect(document.activeElement).toHaveTextContent('Gemini 4');
      await userEvent.keyboard('{Escape}');
      await expect(model).toHaveFocus();
      await userEvent.click(canvas.getByRole('button', { name: 'Effort: Domyślny' }));
      await userEvent.click(
        await within(document.body).findByRole('menuitemradio', { name: 'high' }),
      );
      await expect(canvas.getByRole('button', { name: 'Effort: high' })).toBeVisible();
      await expect(model).toHaveTextContent('Gemini 2 Pro');
      await expect(provider).toBeChecked();
      provider.focus();
      await userEvent.keyboard('{ArrowUp}');
      const codex = canvas.getByRole('radio', { name: 'Codex' });
      await expect(codex).toBeChecked();
      await expect(codex).toHaveFocus();
      await expect(within(selectedCard).queryByRole('button')).toBeNull();
      await expect(
        within(codex.closest<HTMLElement>('[data-choice-card]')!).getByRole('group', {
          name: 'Codex',
        }),
      ).toBeVisible();
      if (resized) {
        // Hit-test the label's padding, not the radio/header or a synthetic label click.
        await (
          await browserPage()
        )
          .elementLocator(selectedCard.querySelector('label')!)
          .click({ position: { x: 4, y: 4 } });
        await expect(provider).toBeChecked();
      }

      await waitFor(() =>
        expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(window.innerWidth),
      );
    } finally {
      if (resized) {
        await settleViewport(original.width, original.height);
      }
    }
  },
};
