import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, userEvent, waitFor, within } from 'storybook/test';
import { readControlledLimits } from '../../../sessions/limits/controlledLimits.stories-support';
import {
  WorkflowExecutionFixture,
  findNowBlock,
} from '../ProjectWorkflowExecution.stories-support';
import { providerLimitsScenario } from '../../../sessions/limits/providerLimits.stories-support';

/*
 * Run with agent on the routed Full Task page: the Now block's second action and its start dialog,
 * once per answer the Runtime can give (`agentStart.stories-support`). Only the Runtime ports are
 * fakes; the dialog reads the check when it opens.
 */
const meta = {
  title: 'SpecFlow/Screens/Run with agent',
  component: WorkflowExecutionFixture,
  excludeStories: ['WorkflowExecutionFixture'],
  parameters: { layout: 'fullscreen' },
  args: { scenario: 'agent-fresh' },
} satisfies Meta<typeof WorkflowExecutionFixture>;
export default meta;
type Story = StoryObj<typeof meta>;

const wait = { timeout: 10000 };

/** Opens the dialog from the Now block and waits for the Runtime's check to settle. */
async function openDialog(canvasElement: HTMLElement) {
  const now = await findNowBlock(canvasElement);
  const direct = within(now).queryByRole('button', {
    name: /^(Run with agent|Continue with agent|Configure agent)$/,
  });
  if (direct) {
    await userEvent.click(direct);
  } else {
    await userEvent.click(
      await within(now).findByRole('button', { name: 'Execution options' }, wait),
    );
    await userEvent.click(
      await within(document.body).findByRole('menuitem', { name: /Configure execution/ }, wait),
    );
  }

  const dialog = await within(document.body).findByRole('dialog', {}, wait);
  await waitFor(() => expect(within(dialog).queryByText(/Checking whether/)).toBeNull(), wait);

  return dialog;
}

/** The footer holds Cancel and one primary action, never a third button. */
async function expectFooter(dialog: HTMLElement, primaryEnabled: boolean) {
  const footer = within(dialog).getByRole('button', { name: 'Cancel' }).parentElement!;
  const buttons = within(footer).getAllByRole('button');
  await expect(buttons).toHaveLength(2);
  await expect(buttons[0]?.textContent).toBe('Cancel');
  await expect(['Run with agent', 'Continue with agent']).toContain(buttons[1]?.textContent);
  if (primaryEnabled) {
    await expect(buttons[1]).toBeEnabled();
  } else {
    await expect(buttons[1]).toBeDisabled();
  }
}

/** Entry: Run with agent leads a ready step; manual start is in its menu. */
export const Entry: Story = {
  play: async ({ canvasElement }) => {
    const now = await findNowBlock(canvasElement);
    const actions = await within(now).findAllByRole(
      'button',
      { name: /Start Implementation|Run with agent/ },
      wait,
    );
    await expect(actions.map((button) => button.textContent)).toEqual(['Run with agent']);
  },
};

/** A new Session: the agent tiles and the model, preselected from the role's settings. */
export const NewSession: Story = {
  play: async ({ canvasElement }) => {
    const dialog = await openDialog(canvasElement);
    await expect(within(dialog).getByText('Run with agent: Implementation')).toBeVisible();
    await expect(within(dialog).queryByText(/t-04/)).toBeNull();
    await expect(await within(dialog).findByRole('radio', { name: /Claude/ }, wait)).toBeChecked();
    await expect(within(dialog).getByText('nevo-1/single-sign-on')).toBeVisible();
    // The work mode the Runtime names for this launch.
    await expect(dialog.querySelector('[data-agent-setting-fact]')).toHaveTextContent(
      'Work mode: Accept edits',
    );
    await expectFooter(dialog, true);
  },
};

/** Same routed entry and Runtime query composition, with real provider-limit fixture metadata. */
export const ProviderLimits: Story = {
  args: { readProviderLimits: () => Promise.resolve(providerLimitsScenario('nearAndAtLimit')) },
};

/** The workflow continues the Session that did the step before: read-only, no picker. */
export const ContinuesSession: Story = {
  args: { scenario: 'agent-reuse' },
  play: async ({ canvasElement }) => {
    const dialog = await openDialog(canvasElement);
    await expect(within(dialog).getByText('Session')).toBeVisible();
    // The Session it continues: its agent, model and effort, its title, and that it keeps history.
    await expect(within(dialog).getByText('Implement token exchange')).toBeVisible();
    await expect(within(dialog).getByText(/Sonnet · high/)).toBeVisible();
    await expect(
      within(dialog).getByText('The agent keeps the history of this conversation.'),
    ).toBeVisible();
    // The choice of a new Session or this one; the preferred one is selected, no agent picker.
    await expect(within(dialog).getByRole('radio', { name: 'Earlier session' })).toBeChecked();
    await expect(within(dialog).queryByRole('radio', { name: /Claude/ })).toBeNull();
    await expectFooter(dialog, true);
  },
};

/** The reviewer's own Session policy: the author's Session is not offered, a new one starts. */
export const ReviewStep: Story = {
  args: { scenario: 'agent-review' },
  play: async ({ canvasElement }) => {
    const dialog = await openDialog(canvasElement);
    await expect(within(dialog).getByText('Run with agent: Review')).toBeVisible();
    await expect(within(dialog).queryByRole('radiogroup', { name: 'Session' })).toBeNull();
    await expect(await within(dialog).findByRole('radio', { name: /Claude/ }, wait)).toBeChecked();
    await expectFooter(dialog, true);
  },
};

/** Three choices: a new Session, the run's latest one and the group's earlier one (preferred). */
export const ThreeSessionChoices: Story = {
  args: { scenario: 'agent-three-options' },
  play: async ({ canvasElement }) => {
    const dialog = await openDialog(canvasElement);
    const choice = within(dialog).getByRole('radiogroup', { name: 'Session' });
    await expect(
      within(choice)
        .getAllByRole('radio')
        .map((segment) => segment.textContent),
    ).toEqual(['New session', 'Latest session', 'Earlier session']);
    await expect(within(choice).getByRole('radio', { name: 'Earlier session' })).toBeChecked();
    await userEvent.click(within(choice).getByRole('radio', { name: 'New session' }));
    await expect(await within(dialog).findByRole('radio', { name: /Claude/ }, wait)).toBeChecked();
    await expectFooter(dialog, true);
  },
};

/**
 * The group's Session is busy: a new Session is selected (the owner's start, never one of its own),
 * the busy one stays in view, disabled, with why.
 */
export const PreferredSessionBusy: Story = {
  args: { scenario: 'agent-reuse-busy' },
  play: async ({ canvasElement }) => {
    const dialog = await openDialog(canvasElement);
    const choice = await within(dialog).findByRole('radiogroup', { name: 'Session' });
    await expect(within(choice).getByRole('radio', { name: 'New session' })).toBeChecked();
    await expect(within(choice).getByRole('radio', { name: 'Earlier session' })).toBeDisabled();
    await expect(within(dialog).getByText(/A turn is running in this session now/)).toBeVisible();
    await waitFor(() => expectFooter(dialog, true), wait);
  },
};

/** Changes SpecFlow cannot attribute: the paths, and Check again inside the alert. */
export const UncommittedChanges: Story = {
  args: { scenario: 'agent-dirty' },
  play: async ({ canvasElement }) => {
    const dialog = await openDialog(canvasElement);
    const alert = within(dialog)
      .getByText('Commit or undo these changes first')
      .closest<HTMLElement>('[role=status]')!;
    await expect(within(alert).getByText('scratch-notes.txt')).toBeVisible();
    await expect(within(alert).getByRole('button', { name: 'Check again' })).toBeVisible();
    await expectFooter(dialog, false);
  },
};

/** The project names no agent and model for the role: never a preselected picker. */
export const NoAgentChosen: Story = {
  args: { scenario: 'agent-no-agent' },
  play: async ({ canvasElement }) => {
    const dialog = await openDialog(canvasElement);
    await expect(within(dialog).getByText('Agent and model not chosen')).toBeVisible();
    await expect(within(dialog).queryByRole('radio')).toBeNull();
    await expectFooter(dialog, false);
  },
};

/**
 * The agent the workflow chose is not ready: the Runtime's own words, the tile marked, and picking a
 * ready agent (a new Session may; the start checks it again) enables the start.
 */
export const ProviderNotReady: Story = {
  args: { scenario: 'agent-provider-not-ready' },
  play: async ({ canvasElement }) => {
    const dialog = await openDialog(canvasElement);
    await expect(within(dialog).getByText(/not signed in on this machine/)).toBeVisible();
    await expectFooter(dialog, false);
    const claude = await within(dialog).findByRole('radio', { name: /Claude/ }, wait);
    await expect(claude).toBeChecked();
    await expect(
      within(claude.closest('label') ?? dialog).getByText('Sign-in needed'),
    ).toBeVisible();
    await userEvent.click(within(dialog).getByRole('radio', { name: /Codex/ }));
    await waitFor(() => expectFooter(dialog, true), wait);
  },
};

/**
 * The role's settings name a model the agent does not offer: the model is not chosen ("Choose a
 * model", the configured id never shown) and Start waits until one of the agent's models is picked.
 */
export const ModelNotOffered: Story = {
  args: { scenario: 'agent-model-not-offered' },
  play: async ({ canvasElement }) => {
    const dialog = await openDialog(canvasElement);
    const trigger = await within(dialog).findByRole('button', { name: /Choose a model/ }, wait);
    await expect(within(dialog).getByText(/No model Claude offers is set/)).toBeVisible();
    await expect(within(dialog).queryByText(/\bsonnet\b/)).toBeNull();
    await expectFooter(dialog, false);
    await userEvent.click(trigger);
    await userEvent.click(
      await within(document.body).findByRole('menuitemradio', { name: /Claude Sonnet/ }, wait),
    );
    await waitFor(() => expect(within(document.body).queryByRole('menu')).toBeNull(), wait);
    await expect(dialog).toBeVisible();
    await waitFor(() => expectFooter(dialog, true), wait);
  },
};

/** The Session to continue no longer exists: it is not offered, and a new Session starts. */
export const SessionUnavailable: Story = {
  args: { scenario: 'agent-session-gone' },
  play: async ({ canvasElement }) => {
    const dialog = await openDialog(canvasElement);
    await waitFor(() => expectFooter(dialog, true), wait);
    await expect(within(dialog).queryByRole('radiogroup', { name: 'Session' })).toBeNull();
    await expect(within(dialog).queryByText(/This session no longer exists\./)).toBeNull();
  },
};

/** Another Task's agent works in this Specification's worktree: a second one waits for it. */
export const CheckoutBusy: Story = {
  args: { scenario: 'agent-checkout-busy' },
  play: async ({ canvasElement }) => {
    const dialog = await openDialog(canvasElement);
    await expect(within(dialog).getByText('Another agent works in this checkout')).toBeVisible();
    // Named by the Task it works on and its Session (the step), never by a Session id (D8).
    await expect(
      within(dialog).getByRole('link', { name: 'Rate-limit session refresh' }),
    ).toBeVisible();
    await expect(
      within(dialog).getByRole('link', { name: 'Implement session refresh limits' }),
    ).toBeVisible();
    await expect(within(dialog).queryByText(/Session s-/)).toBeNull();
    await expectFooter(dialog, false);
  },
};

/** The uncommitted files are what the agent left in a step the owner took over, not outside edits. */
export const DirtyTakenOver: Story = {
  args: { scenario: 'agent-dirty-taken-over' },
  play: async ({ canvasElement }) => {
    const dialog = await openDialog(canvasElement);
    await expect(within(dialog).getByText('Commit or undo these changes first')).toBeVisible();
    await expect(within(dialog).getByText(/before you took its step over/)).toBeVisible();
    await expect(within(dialog).queryByText(/changed outside SpecFlow/)).toBeNull();
    await expect(
      within(dialog).getByRole('link', { name: 'Rate-limit session refresh' }),
    ).toBeVisible();
    await expectFooter(dialog, false);
  },
};

/** Agents of other Specifications work in their worktrees, as many as the project runs at once. */
export const AgentLimit: Story = {
  args: { scenario: 'agent-agent-limit' },
  play: async ({ canvasElement }) => {
    const dialog = await openDialog(canvasElement);
    await expect(
      within(dialog).getByText('As many agents as the project allows are working'),
    ).toBeVisible();
    // The reason in the UI's own words, never the Runtime's English sentence; the setting an
    // admin needs is a secondary line, not part of the sentence.
    await expect(within(dialog).getByText(/as many as this project runs at once/)).toBeVisible();
    await expect(within(dialog).queryByText(/maxConcurrentAgents: 3/)).toBeNull();
    await expect(
      within(dialog).getByText('A project maintainer can raise the limit.', { exact: false }),
    ).toBeVisible();
    await expect(within(dialog).getByText(/^Setting:/)).toHaveTextContent(
      'Setting: sessions.maxConcurrentAgents in .nevo/config.yaml',
    );
    await expectFooter(dialog, false);
  },
};

/** The archetype names an agent profile file the checkout does not have: the Engine says what to fix. */
export const ProfileMissing: Story = {
  args: { scenario: 'agent-profile-missing' },
  play: async ({ canvasElement }) => {
    const dialog = await openDialog(canvasElement);
    await expect(
      within(dialog).getByText('The agent cannot read its profile in this checkout'),
    ).toBeVisible();
    await expect(
      within(dialog).getByText(/Update the branch from its integration branch/),
    ).toBeVisible();
    await expect(within(dialog).getByRole('button', { name: 'Check again' })).toBeVisible();
    await expectFooter(dialog, false);
  },
};

/** The checkout changed after the check: the refused start shows the same blocker as an alert. */
export const RefusedOnSubmit: Story = {
  args: { scenario: 'agent-refused' },
  play: async ({ canvasElement }) => {
    const dialog = await openDialog(canvasElement);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Run with agent' }));
    const alert = await within(dialog).findByRole('alert', {}, wait);
    await expect(within(alert).getByText('Commit or undo these changes first')).toBeVisible();
    // Focus moves to the alert's Check again: it never drops to the page behind the dialog.
    await waitFor(
      () => expect(within(alert).getByRole('button', { name: 'Check again' })).toHaveFocus(),
      wait,
    );
    await expectFooter(dialog, false);
  },
};

/**
 * #317: a review whose role names its agent but no model: the agent is preselected
 * and the picker asks for the model; Run with agent waits for it.
 */
export const ReviewModelUnassigned: Story = {
  args: { scenario: 'agent-review-model-unassigned' },
  play: async ({ canvasElement }) => {
    const dialog = await openDialog(canvasElement);
    await expect(within(dialog).queryByText(/No agent is chosen/)).toBeNull();
    await expect(await within(dialog).findByRole('radio', { name: /Claude/ }, wait)).toBeChecked();
    await expect(within(dialog).getByRole('button', { name: /Choose a model/ })).toBeVisible();
    await expectFooter(dialog, false);
  },
};

/** #317: the role names no agent: nothing is preselected and Run with agent waits for a choice. */
export const ReviewAgentUnassigned: Story = {
  args: { scenario: 'agent-review-agent-unassigned' },
  play: async ({ canvasElement }) => {
    const dialog = await openDialog(canvasElement);
    await expect(within(dialog).queryByText(/No agent is chosen/)).toBeNull();
    await expect(
      await within(dialog).findByText(/settings name no agent. Choose one/, {}, wait),
    ).toBeVisible();
    await expect(within(dialog).queryByText(/Preselected from/)).toBeNull();
    await expectFooter(dialog, false);
  },
};

/** Diagnostic fixture only: real Run dialog with a gated quota response. */
export const ColdLimitsHostProbe: Story = {
  tags: ['!contract'],
  args: {
    scenario: 'agent-fresh',
    readProviderLimits: readControlledLimits,
  },
};

/** A delayed reading must leave the active decision, dialog and footer at their measured positions. */
export const QuotaDeliveryKeepsActiveControls: Story = {
  args: { scenario: 'agent-fresh', readProviderLimits: readControlledLimits },
  play: async ({ canvasElement }) => {
    const dialog = await openDialog(canvasElement);
    const radio = await within(dialog).findByRole('radio', { name: /^Antigravity$/ }, wait);
    await userEvent.click(radio);
    const card = radio.closest<HTMLElement>('[data-choice-card]')!;
    const trigger = within(card).getByRole('button', { name: /Model:|Choose a model/ });
    trigger.scrollIntoView({ block: 'center' });
    const footer = within(dialog).getByRole('button', { name: 'Cancel' }).parentElement!;
    await userEvent.click(trigger);
    await within(document.body).findByRole('menu', {}, wait);
    const before = [trigger, dialog, footer].map((element) => element.getBoundingClientRect());
    window.dispatchEvent(new Event('nevo-probe-resolve-limits'));
    await within(card).findByText('45%', {}, wait);
    await waitFor(async () => {
      for (const [index, element] of [trigger, dialog, footer].entries()) {
        const after = element.getBoundingClientRect();
        await expect(Math.abs(after.top - before[index]!.top)).toBeLessThan(1);
        await expect(Math.abs(after.left - before[index]!.left)).toBeLessThan(1);
      }
    }, wait);
    await userEvent.keyboard('{Escape}');
    await expect(trigger).toHaveFocus();
    await expectFooter(dialog, true);
  },
};
