import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, userEvent, waitFor, within } from 'storybook/test';
import {
  WorkflowExecutionFixture,
  findNowBlock,
} from '../ProjectWorkflowExecution.stories-support';
import { pinStoryClock } from './agentAttempt.stories-support';
import { providerLimitsScenario } from '../../../sessions/limits/providerLimits.stories-support';
import { settleViewport } from '../../../../test-support/viewportSettle.stories-support';

/*
 * Switch agent… (ADR 0036, owner rounds 2–4) on the routed Full Task page: the stopped attempt's one
 * button follows what can run now (Resume agent, or Switch agent… while the provider limit that
 * stopped it still reads 100%, when Resume agent stays possible), the row's `⋯` holds the other
 * decisions, and Switch agent… opens the agent start dialog in its switch mode. The clock is pinned
 * (`pinStoryClock`), so reset times read the same in every run. Only the Runtime ports are fakes.
 */
const meta = {
  title: 'SpecFlow/Screens/Switch agent',
  component: WorkflowExecutionFixture,
  excludeStories: ['WorkflowExecutionFixture'],
  parameters: { layout: 'fullscreen' },
  args: {
    scenario: 'attempt-stopped-limit',
    readProviderLimits: () => Promise.resolve(providerLimitsScenario('claudeAtLimit')),
  },
  beforeEach: pinStoryClock,
} satisfies Meta<typeof WorkflowExecutionFixture>;
export default meta;
type Story = StoryObj<typeof meta>;

const wait = { timeout: 10000 };

function buttonsOf(now: HTMLElement) {
  return Array.from(now.querySelectorAll('[data-now-executor] [data-now-row-commands] button'))
    .filter((button) => !button.hasAttribute('aria-label'))
    .map((button) => button.textContent);
}

async function openRowMenu(now: HTMLElement) {
  await userEvent.click(
    now.querySelector<HTMLElement>(
      '[data-now-executor] [data-now-row-commands] button[aria-label]',
    )!,
  );

  return within(document.body).findByRole('menu', {}, wait);
}

async function openDialog(canvasElement: HTMLElement) {
  const now = await findNowBlock(canvasElement);
  await userEvent.click(await within(now).findByRole('button', { name: 'Switch agent…' }, wait));

  return within(document.body).findByRole('dialog', {}, wait);
}

/**
 * The usage limit that stopped Claude Code is still exhausted: Switch agent… is the one button;
 * Resume agent waits in the `⋯` with the limit and its reset on its second line.
 */
export const LimitExhausted: Story = {
  play: async ({ canvasElement }) => {
    const now = await findNowBlock(canvasElement);
    await waitFor(() => expect(buttonsOf(now)).toEqual(['Switch agent…']), wait);
  },
};

/** The limit reset (the reading shows the window below 100%): Resume agent leads again. */
export const LimitReset: Story = {
  args: { readProviderLimits: () => Promise.resolve(providerLimitsScenario('typical')) },
  play: async ({ canvasElement }) => {
    const now = await findNowBlock(canvasElement);
    await expect(
      await within(now).findByRole('button', { name: 'Resume agent' }, wait),
    ).toBeEnabled();
    await expect(buttonsOf(now)).toEqual(['Resume agent']);
  },
};

/** The row's `⋯` while the limit is exhausted: icons, groups, why Resume agent is not the lead. */
export const MenuOpen: Story = {
  play: async ({ canvasElement }) => {
    const now = await findNowBlock(canvasElement);
    await waitFor(() => expect(buttonsOf(now)).toEqual(['Switch agent…']), wait);
    const menu = await openRowMenu(now);
    const resume = within(menu).getByRole('menuitem', { name: /Resume agent/ });
    await expect(resume).not.toHaveAttribute('aria-disabled', 'true');
    await expect(resume).toHaveTextContent(/Usage limit · \d{1,2}:\d{2}/);
    // The menu fades in: its items are checked once it shows them.
    await waitFor(
      () => expect(within(menu).getByRole('menuitem', { name: 'Take over…' })).toBeVisible(),
      wait,
    );
    await userEvent.keyboard('{Escape}');
    await userEvent.click(within(now).getByRole('button', { name: /More/ }));
    await waitFor(
      () =>
        expect(within(document.body).getByRole('menuitem', { name: 'Open session' })).toBeVisible(),
      wait,
    );
  },
};

/**
 * The dialog: the attempt and why it stopped, what happens to its five files (View files collapsed
 * under it), the next agent (another one preselected while Claude Code's limit is exhausted), and
 * Commit only beside Commit & switch.
 */
export const Dialog: Story = {
  play: async ({ canvasElement }) => {
    const dialog = await openDialog(canvasElement);
    await expect(await within(dialog).findByText('Commit 5 files', {}, wait)).toBeVisible();
    await expect(within(dialog).getByText(/Attempt 2 → 3/)).toBeVisible();
    await expect(within(dialog).getByRole('button', { name: 'Commit only' })).toBeEnabled();
    await expect(within(dialog).getByRole('button', { name: 'Commit & switch' })).toBeVisible();
    await expect(within(dialog).getByRole('button', { name: 'View 5 files' })).toBeVisible();
  },
};

/** The dialog on a phone (375 px): the same order, the footer's buttons wrap. */
export const DialogPhone: Story = {
  play: async ({ canvasElement }) => {
    try {
      await settleViewport(375, 812);
      const dialog = await openDialog(canvasElement);
      await expect(await within(dialog).findByText('Commit 5 files', {}, wait)).toBeVisible();
    } finally {
      await settleViewport();
    }
  },
};

/** After the interrupt: the step waits, ready to continue; Run with agent continues it. */
export const ReadyToContinue: Story = {
  args: { scenario: 'interrupted-committed' },
  play: async ({ canvasElement }) => {
    const now = await findNowBlock(canvasElement);
    await expect(
      await within(now).findByText(/You interrupted attempt 2 by/, {}, wait),
    ).toBeVisible();
    await expect(now).toHaveTextContent(
      /committed as 3f9a1c7 \(5 files\): unfinished, not verified/,
    );
    await expect(
      await within(now).findByRole('button', { name: /Run with agent/ }, wait),
    ).toBeEnabled();
  },
};

/**
 * The interrupt's commit of the work in progress failed: Run with agent waits, Retry commit leads,
 * and Commit as owner… (the owner's own commit, ADR 0029's recovery) is in its `⋯`.
 */
export const ReadyCommitFailed: Story = {
  args: { scenario: 'interrupted-commit-failed' },
  play: async ({ canvasElement }) => {
    const now = await findNowBlock(canvasElement);
    await expect(
      await within(now).findByRole('button', { name: 'Retry commit' }, wait),
    ).toBeEnabled();
    await userEvent.click(
      now.querySelector<HTMLElement>('[data-now-interrupted-actions] button[aria-label]')!,
    );
    const menu = await within(document.body).findByRole('menu', {}, wait);
    await userEvent.click(within(menu).getByRole('menuitem', { name: 'Commit as owner…' }));
    await expect(await within(document.body).findByRole('dialog', {}, wait)).toBeVisible();
  },
};
