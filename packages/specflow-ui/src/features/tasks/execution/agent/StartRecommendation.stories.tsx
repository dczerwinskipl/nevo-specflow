import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, userEvent, within } from 'storybook/test';
import { withLocale } from '../../../../i18n/StoryLocalization';
import { SessionChoiceFixture } from './sessionChoice.stories-support';
import {
  allStopped,
  allUsedUp,
  changed,
  changedWithEarlierEffort,
  noneAvailable,
  nonePreferred,
  noneSuitable,
  onlyAuthorAvailable,
  onlyAuthorWithinLimit,
  otherProvider,
  otherSessionWithinLimit,
  preferredUsedUp,
  recommendedSession,
  repeatedFinding,
  safeDefault,
  sessionAtLimit,
  stoppedProvider,
  stoppedSession,
  switching,
} from './startRecommendation.stories-support';

/*
 * The default of a start in the shared start dialog (ADR 0030 decision 9): the recommended agent or
 * Session is selected and marked at its card; text above the choice appears only for what the choice
 * cannot show.
 */
const meta = {
  title: 'SpecFlow/Screens/Start recommendation',
  component: SessionChoiceFixture,
  decorators: [withLocale('en')],
  parameters: { layout: 'fullscreen' },
  args: otherProvider,
} satisfies Meta<typeof SessionChoiceFixture>;
export default meta;
type Story = StoryObj<typeof meta>;

const wait = { timeout: 10000 };
const pl = [withLocale('pl')];
const openedDialog = () => within(document.body).findByRole('dialog', {}, wait);
const agentOf = async (dialog: HTMLElement, name: string) =>
  within(dialog).findByRole('radio', { name }, wait);

/** The usual case: no text above the choice, the reason at the agent. */
export const OtherProvider: Story = {
  play: async () => {
    const dialog = await openedDialog();
    await expect(await agentOf(dialog, 'Codex')).toBeChecked();
    await expect(dialog.querySelector('[data-start-note]')).toBeNull();
  },
};
export const OtherProviderPolish: Story = { ...OtherProvider, decorators: pl };

/** Another agent picked by hand: with the model and effort the role names for it. */
export const PickedByHand: Story = {
  play: async () => {
    const dialog = await openedDialog();
    await userEvent.click(await agentOf(dialog, 'Claude'));
  },
};
export const PickedByHandPolish: Story = { ...PickedByHand, decorators: pl };

export const LoadingAgents: Story = { args: { ...otherProvider, cataloguePending: true } };
export const LoadingAgentsPolish: Story = { ...LoadingAgents, decorators: pl };

export const SafeDefault: Story = { args: safeDefault };
export const SafeDefaultPolish: Story = { ...SafeDefault, decorators: pl };

export const RecommendedSession: Story = { args: recommendedSession };
export const RecommendedSessionPolish: Story = { ...RecommendedSession, decorators: pl };

export const SessionAtLimit: Story = { args: sessionAtLimit };
export const SessionAtLimitPolish: Story = { ...SessionAtLimit, decorators: pl };

/** The newest Session used its limit, an earlier one of this step can work. */
export const OtherSessionWithinLimit: Story = { args: otherSessionWithinLimit };
export const OtherSessionWithinLimitPolish: Story = {
  ...OtherSessionWithinLimit,
  decorators: pl,
};

export const AllLimitsUsedUp: Story = { args: allUsedUp };
export const AllLimitsUsedUpPolish: Story = { ...AllLimitsUsedUp, decorators: pl };

/** Only the role's agents used their limits. */
export const PreferredLimitsUsedUp: Story = { args: preferredUsedUp };
export const PreferredLimitsUsedUpPolish: Story = { ...PreferredLimitsUsedUp, decorators: pl };

/** Nobody can be chosen: every agent waits for its reset. */
export const AllAgentsStopped: Story = { args: allStopped };
export const AllAgentsStoppedPolish: Story = { ...AllAgentsStopped, decorators: pl };

export const NoSuitableAgent: Story = { args: noneSuitable };
export const NoSuitableAgentPolish: Story = { ...NoSuitableAgent, decorators: pl };

/** Another agent used its limit and can still be chosen. */
export const OnlyAuthorWithinLimit: Story = { args: onlyAuthorWithinLimit };
export const OnlyAuthorWithinLimitPolish: Story = { ...OnlyAuthorWithinLimit, decorators: pl };

/** The role's other agent cannot start, one outside the role can. */
export const OnlyAuthorAvailable: Story = { args: onlyAuthorAvailable };
export const OnlyAuthorAvailablePolish: Story = { ...OnlyAuthorAvailable, decorators: pl };

/** Only an agent outside the role can start. */
export const NoPreferredAgent: Story = { args: nonePreferred };
export const NoPreferredAgentPolish: Story = { ...NoPreferredAgent, decorators: pl };

export const NoAgentAvailable: Story = { args: noneAvailable };
export const NoAgentAvailablePolish: Story = { ...NoAgentAvailable, decorators: pl };

export const RepeatedFinding: Story = { args: repeatedFinding };
export const RepeatedFindingPolish: Story = { ...RepeatedFinding, decorators: pl };

/** The start that accepted the earlier default was refused. */
export const Changed: Story = {
  args: changed,
  play: async () => {
    const dialog = await openedDialog();
    await expect(await agentOf(dialog, 'Claude')).toBeChecked();
    await userEvent.click(
      within(dialog).getByRole('button', { name: /^(Run with agent|Uruchom agenta)$/ }),
    );
    await within(dialog).findByRole('alert', {}, wait);
    await expect(await agentOf(dialog, 'Codex')).toBeChecked();
  },
};
export const ChangedPolish: Story = { ...Changed, decorators: pl };

/** The same after an effort was taken over from earlier work. */
export const ChangedWithEarlierEffort: Story = { ...Changed, args: changedWithEarlierEffort };
export const ChangedWithEarlierEffortPolish: Story = {
  ...ChangedWithEarlierEffort,
  decorators: pl,
};

export const SwitchAgent: Story = { args: switching };
export const SwitchAgentPolish: Story = { ...SwitchAgent, decorators: pl };

/** An agent its provider's limit stopped: listed with its reset, and no choice until then. */
export const StoppedAgent: Story = {
  args: stoppedProvider,
  play: async () => {
    const dialog = await openedDialog();
    await expect(await agentOf(dialog, 'Claude')).toBeDisabled();
  },
};
export const StoppedAgentPolish: Story = { ...StoppedAgent, decorators: pl };

/** The same for a Session of that provider. */
export const StoppedSession: Story = { args: stoppedSession };
export const StoppedSessionPolish: Story = { ...StoppedSession, decorators: pl };
