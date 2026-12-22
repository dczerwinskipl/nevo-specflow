import { useId, useMemo, useState } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect } from 'storybook/test';
import { withLocale } from '../../../i18n/StoryLocalization';
import { SessionTelemetrySection } from '../managed/context/SessionTelemetrySection';
import { fullTelemetrySnapshot } from '../managed/context/sessionTelemetry.stories-support';
import { managedProviders } from '../start/catalogue/providerDescriptors.stories-support';
import { startCatalogueFromProviders } from '../start/catalogue/fromProviderDescriptors';
import { AgentConfiguration } from '../start/fields/AgentConfiguration';
import { providerLimitsScenario, providerLimitsSource } from './providerLimits.stories-support';

type Scenario = Parameters<typeof providerLimitsScenario>[0];

/**
 * One provider's limits in both places that show them, from the same reading: the agent picker's
 * tiles (short labels, percent only, reset time from 90%) and the Session Context panel's "Provider
 * limits" (full labels, "% used", every known reset time). Both choose the windows by one rule
 * (`selectLimitWindows`) and share the bar, the tier colours and the stale mark.
 */
function SideBySide({ scenario, providerId }: { scenario: Scenario; providerId: string }) {
  const [client] = useState(
    () => new QueryClient({ defaultOptions: { queries: { retry: false } } }),
  );
  const legend = useId();
  const limits = useMemo(() => providerLimitsScenario(scenario), [scenario]);
  const catalogue = useMemo(() => startCatalogueFromProviders(managedProviders), []);
  const reading = limits.items.find((item) => item.providerId === providerId)?.limits;

  return (
    <QueryClientProvider client={client}>
      <div className="flex flex-wrap items-start gap-8 p-6 text-content-primary">
        {/* The New Session form's width: one tile per row. */}
        <div className="@container grid w-[560px] gap-1.5">
          <span id={legend} className="text-label-md">
            Agent
          </span>
          <AgentConfiguration
            catalogue={catalogue}
            providerId={providerId}
            labelledBy={legend}
            onSelect={() => undefined}
            limits={providerLimitsSource(limits)}
          />
        </div>
        {/* The ~330 px Secondary column Context renders in. */}
        <div className="w-[330px]">
          {reading && (
            <SessionTelemetrySection telemetry={{ ...fullTelemetrySnapshot, limits: reading }} />
          )}
        </div>
      </div>
    </QueryClientProvider>
  );
}

const meta = {
  decorators: [withLocale('pl')],
  title: 'SpecFlow/Components/Provider Limits',
  component: SideBySide,
  tags: ['contract'],
  parameters: { layout: 'fullscreen' },
  args: { scenario: 'nearAndAtLimit', providerId: 'antigravity' },
  argTypes: {
    scenario: {
      control: 'select',
      options: ['typical', 'nearAndAtLimit', 'staleAll', 'stalePartial', 'hidden'],
    },
    providerId: { control: 'select', options: ['claude', 'codex', 'antigravity'] },
  },
} satisfies Meta<typeof SideBySide>;
export default meta;
type Story = StoryObj<typeof meta>;

/** Antigravity: the most used model group per length, named in both places. */
export const AntigravityNearAndAtLimit: Story = {
  play: async ({ canvas }) => {
    await expect(await canvas.findByText('Gemini Models')).toBeVisible();
    await expect(canvas.getByText('Gemini Models · 5 godzin')).toBeVisible();
    await expect(canvas.getByText('+2 więcej')).toBeVisible();
  },
};

/** Claude: the weekly window at 93%, its reset time on the tile and in Context. */
export const ClaudeNearLimit: Story = { args: { providerId: 'claude' } };

/** A stale reading: each affected window is marked on the tile and in Context. */
export const ClaudeStale: Story = { args: { providerId: 'claude', scenario: 'staleAll' } };

/** Codex's five-hour window past its reset time: only that window is marked. */
export const CodexStalePartial: Story = { args: { providerId: 'codex', scenario: 'stalePartial' } };
