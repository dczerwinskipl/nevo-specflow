import type { Meta, StoryObj } from '@storybook/react-vite';
import type { SecuredWork } from '@nevo/specflow-contracts/workflow';
import { expect, userEvent, waitFor, within } from 'storybook/test';
import {
  WorkflowExecutionFixture,
  findNowBlock,
} from '../ProjectWorkflowExecution.stories-support';
import { SPEC, TASK } from '../projections.stories-support';
import { ATTEMPT_ID, pinStoryClock } from '../agent/agentAttempt.stories-support';
import { providerLimitsScenario } from '../../../sessions/limits/providerLimits.stories-support';
import { settleViewport } from '../../../../test-support/viewportSettle.stories-support';

/*
 * The agent's work set aside or discarded instead of committed (ADR 0037) on the routed Full Task
 * page: Set aside work and suspend… and Discard work and suspend… in a held suspension's `⋯`,
 * Switch agent, set work aside… and Switch agent, discard work… in a stopped attempt's `⋯`, their
 * confirmations, and the set-aside and discarded work under the Now block with Restore (one
 * button) and Drop… (`⋯`). The clock is pinned; only the Runtime ports are fakes.
 */
const meta = {
  title: 'SpecFlow/Screens/Set-aside and discarded work',
  component: WorkflowExecutionFixture,
  excludeStories: ['WorkflowExecutionFixture'],
  parameters: { layout: 'fullscreen' },
  args: { scenario: 'attempt-suspension-held' },
  beforeEach: pinStoryClock,
} satisfies Meta<typeof WorkflowExecutionFixture>;
export default meta;
type Story = StoryObj<typeof meta>;

const wait = { timeout: 10000 };

const discarded = (restore: SecuredWork['restore']): SecuredWork => ({
  disposition: 'discard',
  attemptId: ATTEMPT_ID,
  subject: { kind: 'task', specId: SPEC, taskId: TASK },
  step: 'implement',
  stepTitle: 'Implementation',
  attempt: 2,
  ended: 'interrupted',
  at: '2026-12-15T11:40:00Z',
  sha: '9f3c2a1b7d4e5f60718293a4b5c6d7e8f9012345',
  base: '1a2b3c4d5e6f708192a3b4c5d6e7f80910111213',
  paths: [
    'src/auth/refresh.ts',
    'src/auth/state.ts',
    'src/auth/session.test.ts',
    'docs/auth.md',
    'package.json',
  ],
  count: 5,
  restore,
});

async function openRowMenu(canvasElement: HTMLElement) {
  const now = await findNowBlock(canvasElement);
  const trigger = await waitFor(() => {
    const found = now.querySelector<HTMLElement>(
      '[data-now-executor] [data-now-row-commands] button[aria-label]',
    );
    if (!found) {
      throw new Error('The row has no ⋯ yet');
    }

    return found;
  }, wait);
  await userEvent.click(trigger);

  return within(document.body).findByRole('menu', {}, wait);
}

async function findDiscarded(canvasElement: HTMLElement) {
  const now = await findNowBlock(canvasElement);

  return within(now).findByRole(
    'region',
    { name: /Discarded work|Set-aside work|Set-aside and discarded work|Porzucona praca|Odłożona/ },
    wait,
  );
}

/** A held suspension's `⋯`: Discard work and suspend…, available. */
export const HeldDiscardMenu: Story = {
  play: async ({ canvasElement }) => {
    const menu = await openRowMenu(canvasElement);
    const item = await within(menu).findByRole('menuitem', { name: 'Discard work and suspend…' });
    await waitFor(() => expect(item).not.toHaveAttribute('data-disabled'), wait);
  },
};

/** A file Git cannot keep exactly: the item is disabled and says why on its second line. */
export const HeldDiscardUnavailable: Story = {
  args: {
    work: {
      heldDiscard: {
        kind: 'unavailable',
        code: 'WORKFLOW_WORK_UNSUPPORTED',
        message: 'display only',
        paths: ['assets/recording.mp4'],
      },
    },
  },
  play: async ({ canvasElement }) => {
    const menu = await openRowMenu(canvasElement);
    const item = await within(menu).findByRole('menuitem', { name: /Discard work and suspend/ });
    await waitFor(() => expect(item).toHaveTextContent('Git cannot keep these files'), wait);
    await expect(item).toHaveAttribute('data-disabled');
  },
};

/** The confirmation: the files set back, SpecFlow's documents committed, recoverable. */
export const HeldDiscardDialog: Story = {
  play: async ({ canvasElement }) => {
    const menu = await openRowMenu(canvasElement);
    const item = await within(menu).findByRole('menuitem', { name: 'Discard work and suspend…' });
    await waitFor(() => expect(item).not.toHaveAttribute('data-disabled'), wait);
    await userEvent.click(item);
    const dialog = await within(document.body).findByRole('alertdialog', {}, wait);
    await expect(within(dialog).getByRole('button', { name: 'Discard and suspend' })).toBeVisible();
  },
};

/** The confirmation in Polish. */
export const HeldDiscardDialogPolish: Story = {
  args: { locale: 'pl' },
  play: async ({ canvasElement }) => {
    const menu = await openRowMenu(canvasElement);
    const item = await within(menu).findByRole('menuitem', { name: 'Porzuć pracę i wstrzymaj…' });
    await waitFor(() => expect(item).not.toHaveAttribute('data-disabled'), wait);
    await userEvent.click(item);
    await within(document.body).findByRole('alertdialog', {}, wait);
  },
};

const stoppedAtLimit = {
  scenario: 'attempt-stopped-limit',
  readProviderLimits: () => Promise.resolve(providerLimitsScenario('claudeAtLimit')),
} as const;

async function openSwitchDiscard(canvasElement: HTMLElement) {
  const menu = await openRowMenu(canvasElement);
  await userEvent.click(
    await within(menu).findByRole('menuitem', { name: 'Switch agent, discard work…' }),
  );

  return within(document.body).findByRole('dialog', {}, wait);
}

/** A stopped attempt's `⋯`: Switch agent, discard work… beside the other decisions. */
export const SwitchDiscardMenu: Story = {
  args: stoppedAtLimit,
  play: async ({ canvasElement }) => {
    const menu = await openRowMenu(canvasElement);
    await expect(
      await within(menu).findByRole('menuitem', { name: 'Switch agent, discard work…' }),
    ).toBeInTheDocument();
  },
};

/**
 * Switch agent… in its discard mode: the agent's three files are discarded, recoverable; SpecFlow's
 * two documents are committed, so they are neither counted nor listed as discarded.
 */
export const SwitchDiscardDialog: Story = {
  args: stoppedAtLimit,
  play: async ({ canvasElement }) => {
    const dialog = await openSwitchDiscard(canvasElement);
    await expect(
      await within(dialog).findByText('Discard 3 changed files.', {}, wait),
    ).toBeVisible();
    await userEvent.click(within(dialog).getByText(/^Details/));
    await expect(within(dialog).getByText('src/auth/state.ts')).toBeVisible();
    await expect(within(dialog).queryByText(/task\.md$/)).toBeNull();
    await expect(
      within(dialog).getByRole('button', { name: /^Discard and switch to / }),
    ).toBeVisible();
  },
};

/** The check says the work cannot be discarded: why, with the file, and nothing can be sent. */
export const SwitchDiscardRefused: Story = {
  args: {
    ...stoppedAtLimit,
    work: {
      switchDiscard: {
        kind: 'unavailable',
        code: 'WORKFLOW_WORK_UNSUPPORTED',
        message: 'display only',
        paths: ['assets/recording.mp4'],
      },
    },
  },
  play: async ({ canvasElement }) => {
    const dialog = await openSwitchDiscard(canvasElement);
    await expect(
      await within(dialog).findByText('The work cannot be discarded now.', {}, wait),
    ).toBeVisible();
    await expect(
      within(dialog).getByRole('button', { name: /^Discard and switch to / }),
    ).toBeDisabled();
  },
};

/**
 * After Switch agent, discard work… ended the attempt (the step waits, ready to continue): the
 * notice says the work is discarded, and Discarded work offers Restore.
 */
export const DiscardedAfterSwitch: Story = {
  args: {
    scenario: 'interrupted-committed',
    work: {
      interruptedSecure: 'discard',
      discarded: [discarded({ kind: 'available', tier: 'B' })],
    },
  },
  play: async ({ canvasElement }) => {
    const section = await findDiscarded(canvasElement);
    await expect(within(section).getByRole('button', { name: 'Restore' })).toBeVisible();
  },
};

/**
 * The discard of the held work failed (its snapshot): the notice says the discard failed and offers
 * Retry discard, never Retry commit; nothing of the workflow can change until it is discarded.
 */
export const HeldDiscardFailed: Story = {
  args: { scenario: 'finished-commit-failed', work: { finishedSecure: 'discard' } },
  play: async ({ canvasElement }) => {
    const now = await findNowBlock(canvasElement);
    const alert = await within(now).findByRole('alert', {}, wait);
    await expect(within(alert).getByText(/Discarding the agent’s work of/)).toBeVisible();
    await expect(within(alert).getByRole('button', { name: 'Retry discard' })).toBeVisible();
    await expect(within(alert).queryByRole('button', { name: 'Retry commit' })).toBeNull();
    await expect(within(now).getByRole('button', { name: 'Run with agent' })).toBeDisabled();
  },
};

/** Restore was asked for: the files come back when the step next starts, before the agent runs. */
export const RestoreRequested: Story = {
  args: {
    scenario: 'interrupted-committed',
    work: { interruptedSecure: 'discard', discarded: [discarded({ kind: 'requested' })] },
  },
  play: async ({ canvasElement }) => {
    const section = await findDiscarded(canvasElement);
    await expect(
      within(section).getByText(/Comes back when Implementation next starts/),
    ).toBeVisible();
    await expect(within(section).queryByRole('button', { name: 'Restore' })).toBeNull();
  },
};

const refused = discarded({
  kind: 'unavailable',
  reason: 'files',
  code: 'WORKFLOW_WORK_RESTORE_REFUSED',
  message: 'display only',
  paths: ['src/auth/state.ts'],
});

/** Restore cannot apply without a merge: why in the row, Restore disabled in the `⋯` with Drop…. */
export const RestoreRefused: Story = {
  args: {
    scenario: 'interrupted-committed',
    work: { interruptedSecure: 'discard', discarded: [refused] },
  },
  play: async ({ canvasElement }) => {
    const section = await findDiscarded(canvasElement);
    await expect(within(section).getByText(/Cannot restore: src\/auth\/state.ts/)).toBeVisible();
    await userEvent.click(section.querySelector<HTMLElement>('[data-now-row-menu] button')!);
    const menu = await within(document.body).findByRole('menu', {}, wait);
    await expect(within(menu).getByRole('menuitem', { name: /Restore/ })).toHaveAttribute(
      'data-disabled',
    );
  },
};

/**
 * Another discard of the same Task is restored at the next start already: Restore of this one says
 * why it waits and what to do, without a code.
 */
export const RestoreWaiting: Story = {
  args: {
    scenario: 'interrupted-committed',
    work: {
      interruptedSecure: 'discard',
      discarded: [
        discarded({
          kind: 'unavailable',
          reason: 'restore-waiting',
          code: 'WORKFLOW_WORK_RESTORE_REFUSED',
          message: 'display only',
        }),
        {
          ...discarded({ kind: 'requested' }),
          attemptId: '5b0e7c1a-3d2f-4e8a-9b6c-1f2e3d4c5b6a',
          attempt: 1,
          at: '2026-12-15T10:05:00Z',
          paths: ['src/auth/refresh.ts'],
          count: 1,
        },
      ],
    },
  },
  play: async ({ canvasElement }) => {
    const section = await findDiscarded(canvasElement);
    await expect(within(section).getByText(/only one can\. Drop that one/)).toBeVisible();
    await expect(section).not.toHaveTextContent(/WORKFLOW_/);
  },
};

/** Drop… asks first: the files are deleted for good. */
export const DropDialog: Story = {
  args: {
    scenario: 'interrupted-committed',
    work: {
      interruptedSecure: 'discard',
      discarded: [discarded({ kind: 'available', tier: 'B' })],
    },
  },
  play: async ({ canvasElement }) => {
    const section = await findDiscarded(canvasElement);
    await userEvent.click(section.querySelector<HTMLElement>('[data-now-row-menu] button')!);
    const menu = await within(document.body).findByRole('menu', {}, wait);
    await userEvent.click(within(menu).getByRole('menuitem', { name: 'Drop…' }));
    const dialog = await within(document.body).findByRole('alertdialog', {}, wait);
    await expect(within(dialog).getByRole('button', { name: 'Drop' })).toBeVisible();
  },
};

/** Discarded work in Polish, Restore refused. */
export const RestoreRefusedPolish: Story = {
  args: {
    scenario: 'interrupted-committed',
    locale: 'pl',
    work: { interruptedSecure: 'discard', discarded: [refused] },
  },
  play: async ({ canvasElement }) => {
    await findDiscarded(canvasElement);
  },
};

/** On a phone (375 px): the row's text wraps, Restore and the `⋯` stay on the row. */
export const DiscardedPhone: Story = {
  args: {
    scenario: 'interrupted-committed',
    work: {
      interruptedSecure: 'discard',
      discarded: [discarded({ kind: 'available', tier: 'B' })],
    },
  },
  play: async ({ canvasElement }) => {
    try {
      await settleViewport(375, 812);
      const section = await findDiscarded(canvasElement);
      await expect(within(section).getByRole('button', { name: 'Restore' })).toBeVisible();
    } finally {
      await settleViewport();
    }
  },
};

const setAside = (restore: SecuredWork['restore']): SecuredWork => ({
  ...discarded(restore),
  disposition: 'set-aside',
});

/** A held suspension's `⋯`: Set aside work and suspend… beside Discard work and suspend…. */
export const HeldSetAsideMenu: Story = {
  play: async ({ canvasElement }) => {
    const menu = await openRowMenu(canvasElement);
    const item = await within(menu).findByRole('menuitem', { name: 'Set aside work and suspend…' });
    await waitFor(() => expect(item).not.toHaveAttribute('data-disabled'), wait);
    await expect(
      within(menu).getByRole('menuitem', { name: 'Discard work and suspend…' }),
    ).toBeInTheDocument();
  },
};

/** The set-aside confirmation: nothing is lost, kept until restored or dropped, blocks Close. */
export const HeldSetAsideDialog: Story = {
  play: async ({ canvasElement }) => {
    const menu = await openRowMenu(canvasElement);
    const item = await within(menu).findByRole('menuitem', { name: 'Set aside work and suspend…' });
    await waitFor(() => expect(item).not.toHaveAttribute('data-disabled'), wait);
    await userEvent.click(item);
    const dialog = await within(document.body).findByRole('alertdialog', {}, wait);
    await expect(
      within(dialog).getByRole('button', { name: 'Set aside and suspend' }),
    ).toBeVisible();
    await expect(within(dialog).getByText(/cannot close while it exists/)).toBeVisible();
  },
};

/** The set-aside confirmation in Polish. */
export const HeldSetAsideDialogPolish: Story = {
  args: { locale: 'pl' },
  play: async ({ canvasElement }) => {
    const menu = await openRowMenu(canvasElement);
    const item = await within(menu).findByRole('menuitem', { name: 'Odłóż pracę i wstrzymaj…' });
    await waitFor(() => expect(item).not.toHaveAttribute('data-disabled'), wait);
    await userEvent.click(item);
    const dialog = await within(document.body).findByRole('alertdialog', {}, wait);
    await expect(within(dialog).getByRole('button', { name: 'Odłóż i wstrzymaj' })).toBeVisible();
  },
};

/** Switch agent… in its set-aside mode: the primary names the disposition. */
export const SwitchSetAsideDialog: Story = {
  args: stoppedAtLimit,
  play: async ({ canvasElement }) => {
    const menu = await openRowMenu(canvasElement);
    await userEvent.click(
      await within(menu).findByRole('menuitem', { name: 'Switch agent, set work aside…' }),
    );
    const dialog = await within(document.body).findByRole('dialog', {}, wait);
    await expect(
      await within(dialog).findByText('Set aside 3 changed files.', {}, wait),
    ).toBeVisible();
    await expect(
      within(dialog).getByRole('button', { name: /^Set aside and switch to / }),
    ).toBeVisible();
    await expect(
      within(dialog).getByRole('button', { name: 'Set aside without starting' }),
    ).toBeVisible();
  },
};

/** After Switch agent, set work aside…: the notice says so, and the list offers Restore. */
export const SetAsideAfterSwitch: Story = {
  args: {
    scenario: 'interrupted-committed',
    work: {
      interruptedSecure: 'set-aside',
      discarded: [setAside({ kind: 'available', tier: 'B' })],
    },
  },
  play: async ({ canvasElement }) => {
    const section = await findDiscarded(canvasElement);
    await expect(within(section).getByText(/· set aside .* ago$/)).toBeVisible();
    await expect(within(section).getByText(/cannot close while it is set aside/)).toBeVisible();
    await expect(within(section).getByRole('button', { name: 'Restore' })).toBeVisible();
  },
};

/** Set-aside and discarded work of the same Task, each named by its disposition. */
export const SetAsideAndDiscarded: Story = {
  args: {
    scenario: 'interrupted-committed',
    work: {
      interruptedSecure: 'set-aside',
      discarded: [
        setAside({ kind: 'available', tier: 'B' }),
        {
          ...discarded({ kind: 'available', tier: 'B' }),
          attemptId: '5b0e7c1a-3d2f-4e8a-9b6c-1f2e3d4c5b6a',
          attempt: 1,
          at: '2026-12-15T10:05:00Z',
          paths: ['src/auth/refresh.ts'],
          count: 1,
        },
      ],
    },
  },
  play: async ({ canvasElement }) => {
    const section = await findDiscarded(canvasElement);
    await expect(section.querySelectorAll('[data-secured-work-item]')).toHaveLength(2);
  },
};

/** Setting the held work aside failed: Retry set aside, never Retry commit. */
export const HeldSetAsideFailed: Story = {
  args: { scenario: 'finished-commit-failed', work: { finishedSecure: 'set-aside' } },
  play: async ({ canvasElement }) => {
    const now = await findNowBlock(canvasElement);
    const alert = await within(now).findByRole('alert', {}, wait);
    await expect(within(alert).getByText(/Setting the agent’s work of/)).toBeVisible();
    await expect(within(alert).getByRole('button', { name: 'Retry set aside' })).toBeVisible();
    await expect(within(alert).queryByRole('button', { name: 'Retry commit' })).toBeNull();
  },
};

/** Drop… of set-aside work asks first, naming it set-aside. */
export const SetAsideDropDialog: Story = {
  args: {
    scenario: 'interrupted-committed',
    work: {
      interruptedSecure: 'set-aside',
      discarded: [setAside({ kind: 'available', tier: 'B' })],
    },
  },
  play: async ({ canvasElement }) => {
    const section = await findDiscarded(canvasElement);
    await userEvent.click(section.querySelector<HTMLElement>('[data-now-row-menu] button')!);
    const menu = await within(document.body).findByRole('menu', {}, wait);
    await userEvent.click(within(menu).getByRole('menuitem', { name: 'Drop…' }));
    const dialog = await within(document.body).findByRole('alertdialog', {}, wait);
    await expect(
      within(dialog).getByText(/Drop the set-aside work of Implementation/),
    ).toBeVisible();
  },
};

/** Set-aside work in Polish. */
export const SetAsidePolish: Story = {
  args: {
    scenario: 'interrupted-committed',
    locale: 'pl',
    work: {
      interruptedSecure: 'set-aside',
      discarded: [setAside({ kind: 'available', tier: 'B' })],
    },
  },
  play: async ({ canvasElement }) => {
    await findDiscarded(canvasElement);
  },
};

async function openCancel(canvasElement: HTMLElement) {
  const canvas = within(canvasElement);
  await findNowBlock(canvasElement);
  const [more] = canvas.getAllByRole('button', { name: 'More actions' });
  await userEvent.click(more!);
  await userEvent.click(
    await within(document.body).findByRole('menuitem', { name: 'Cancel task' }, wait),
  );

  return within(document.body).findByRole('dialog', {}, wait);
}

const cancelWithSetAside = {
  scenario: 'interrupted-committed',
  work: { interruptedSecure: 'set-aside', discarded: [setAside({ kind: 'available', tier: 'B' })] },
} as const;

/** Cancel task keeps the Task's set-aside work and says so; Drop set-aside work… deletes it. */
export const CancelKeepsSetAside: Story = {
  args: cancelWithSetAside,
  play: async ({ canvasElement }) => {
    const dialog = await openCancel(canvasElement);
    await expect(
      await within(dialog).findByText(/Cancelling keeps the set-aside work/, {}, wait),
    ).toBeVisible();
    await expect(
      within(dialog).getByRole('button', { name: 'Drop set-aside work…' }),
    ).toBeVisible();
  },
};

/** Drop set-aside work… is a destructive confirmation that lists what it drops. */
export const CancelDropSetAsideDialog: Story = {
  args: cancelWithSetAside,
  play: async ({ canvasElement }) => {
    const dialog = await openCancel(canvasElement);
    await userEvent.click(
      await within(dialog).findByRole('button', { name: 'Drop set-aside work…' }, wait),
    );
    const confirm = await within(document.body).findByRole('alertdialog', {}, wait);
    await expect(within(confirm).getByText(/Implementation attempt 2 \(5 files\)/)).toBeVisible();
    await expect(
      within(confirm).getByRole('button', { name: 'Drop set-aside work' }),
    ).toBeVisible();
  },
};
