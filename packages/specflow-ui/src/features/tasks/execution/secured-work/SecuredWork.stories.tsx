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
 * page: Stash & suspend… and Discard & suspend… in a held suspension's `⋯`,
 * Switch agent, stash work… and Switch agent, discard work… in a stopped attempt's `⋯`, their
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
    { name: /Discarded work|Stashed changes|Porzucona praca|Zmiany w stashu/ },
    wait,
  );
}

/** A held suspension's `⋯`: Discard work and suspend…, available. */
export const HeldDiscardMenu: Story = {
  play: async ({ canvasElement }) => {
    const menu = await openRowMenu(canvasElement);
    const item = await within(menu).findByRole('menuitem', { name: 'Discard & suspend…' });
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
    const item = await within(menu).findByRole('menuitem', { name: /Discard & suspend/ });
    await waitFor(() => expect(item).toHaveTextContent('Git cannot keep these files'), wait);
    await expect(item).toHaveAttribute('data-disabled');
  },
};

/** The confirmation: the files set back, SpecFlow's documents committed, recoverable. */
export const HeldDiscardDialog: Story = {
  play: async ({ canvasElement }) => {
    const menu = await openRowMenu(canvasElement);
    const item = await within(menu).findByRole('menuitem', { name: 'Discard & suspend…' });
    await waitFor(() => expect(item).not.toHaveAttribute('data-disabled'), wait);
    await userEvent.click(item);
    const dialog = await within(document.body).findByRole('alertdialog', {}, wait);
    await expect(within(dialog).getByRole('button', { name: 'Discard & suspend' })).toBeVisible();
  },
};

/** The confirmation in Polish. */
export const HeldDiscardDialogPolish: Story = {
  args: { locale: 'pl' },
  play: async ({ canvasElement }) => {
    const menu = await openRowMenu(canvasElement);
    const item = await within(menu).findByRole('menuitem', { name: 'Porzuć i wstrzymaj…' });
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
    await expect(await within(dialog).findByText('Discard 3 files', {}, wait)).toBeVisible();
    await userEvent.click(within(dialog).getByRole('button', { name: 'View 3 files' }));
    await expect(within(dialog).getByText('src/auth/state.ts')).toBeVisible();
    await expect(within(dialog).queryByText(/task\.md$/)).toBeNull();
    await expect(within(dialog).getByRole('button', { name: 'Discard & switch' })).toBeVisible();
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
    await expect(within(dialog).getByRole('button', { name: 'Discard & switch' })).toBeDisabled();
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
    await expect(within(now).getByRole('button', { name: 'Run with agent…' })).toBeDisabled();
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

/** A held suspension's `⋯`: Stash & suspend… beside Discard & suspend…. */
export const HeldSetAsideMenu: Story = {
  play: async ({ canvasElement }) => {
    const menu = await openRowMenu(canvasElement);
    const item = await within(menu).findByRole('menuitem', { name: 'Stash & suspend…' });
    await waitFor(() => expect(item).not.toHaveAttribute('data-disabled'), wait);
    await expect(
      within(menu).getByRole('menuitem', { name: 'Discard & suspend…' }),
    ).toBeInTheDocument();
  },
};

/** The stash confirmation: recoverable with Restore, blocks Close; the files behind View files. */
export const HeldSetAsideDialog: Story = {
  play: async ({ canvasElement }) => {
    const menu = await openRowMenu(canvasElement);
    const item = await within(menu).findByRole('menuitem', { name: 'Stash & suspend…' });
    await waitFor(() => expect(item).not.toHaveAttribute('data-disabled'), wait);
    await userEvent.click(item);
    const dialog = await within(document.body).findByRole('alertdialog', {}, wait);
    await expect(within(dialog).getByRole('button', { name: 'Stash & suspend' })).toBeVisible();
    await expect(
      within(dialog).getByText('Recoverable with Restore. Blocks specification closure.'),
    ).toBeVisible();
  },
};

/** The set-aside confirmation in Polish. */
export const HeldSetAsideDialogPolish: Story = {
  args: { locale: 'pl' },
  play: async ({ canvasElement }) => {
    const menu = await openRowMenu(canvasElement);
    const item = await within(menu).findByRole('menuitem', { name: 'Stash i wstrzymaj…' });
    await waitFor(() => expect(item).not.toHaveAttribute('data-disabled'), wait);
    await userEvent.click(item);
    const dialog = await within(document.body).findByRole('alertdialog', {}, wait);
    await expect(within(dialog).getByRole('button', { name: 'Stash i wstrzymaj' })).toBeVisible();
  },
};

/** Switch agent… in its set-aside mode: the primary names the disposition. */
export const SwitchSetAsideDialog: Story = {
  args: stoppedAtLimit,
  play: async ({ canvasElement }) => {
    const menu = await openRowMenu(canvasElement);
    await userEvent.click(
      await within(menu).findByRole('menuitem', { name: 'Switch agent, stash work…' }),
    );
    const dialog = await within(document.body).findByRole('dialog', {}, wait);
    await expect(await within(dialog).findByText('Stash 3 files', {}, wait)).toBeVisible();
    await expect(within(dialog).getByRole('button', { name: 'Stash & switch' })).toBeVisible();
    await expect(within(dialog).getByRole('button', { name: 'Stash only' })).toBeVisible();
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
    await expect(within(section).getByText(/· stashed .* ago$/)).toBeVisible();
    await expect(within(section).getByText(/Blocks specification closure until/)).toBeVisible();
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

/** Stashing the held work failed: Retry stash, never Retry commit. */
export const HeldSetAsideFailed: Story = {
  args: { scenario: 'finished-commit-failed', work: { finishedSecure: 'set-aside' } },
  play: async ({ canvasElement }) => {
    const now = await findNowBlock(canvasElement);
    const alert = await within(now).findByRole('alert', {}, wait);
    await expect(within(alert).getByText(/Stashing the agent’s work of/)).toBeVisible();
    await expect(within(alert).getByRole('button', { name: 'Retry stash' })).toBeVisible();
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
      within(dialog).getByText(/Drop the stashed changes of Implementation/),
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

/** Cancel task lists the Task's stashed changes; unchecked, the cancel keeps them. */
export const CancelKeepsSetAside: Story = {
  args: cancelWithSetAside,
  play: async ({ canvasElement }) => {
    const dialog = await openCancel(canvasElement);
    await expect(
      await within(dialog).findByText(/Implementation · Attempt 2 · \d+ files?/, {}, wait),
    ).toBeVisible();
    await expect(
      within(dialog).getByRole('checkbox', { name: 'Permanently delete stashed changes' }),
    ).not.toBeChecked();
    await expect(
      within(dialog).getByText(
        'Stashed changes will be preserved and block specification closure.',
      ),
    ).toBeVisible();
  },
};

/** Checked, Cancel task deletes the listed stashed changes once the Task is cancelled. */
export const CancelDeleteStashedChanges: Story = {
  args: cancelWithSetAside,
  play: async ({ canvasElement }) => {
    const dialog = await openCancel(canvasElement);
    await userEvent.click(
      await within(dialog).findByRole(
        'checkbox',
        { name: 'Permanently delete stashed changes' },
        wait,
      ),
    );
    await expect(
      within(dialog).getByText('Deleted for good when you cancel the task.'),
    ).toBeVisible();
    await expect(within(dialog).getByRole('button', { name: 'Cancel task' })).toBeEnabled();
  },
};

/**
 * The agent proposed to set its work aside (`workflow finish --work set-aside`): Confirm starts from
 * it (the primary sets the work aside), the note says so; the owner may choose another from `⋯`.
 */
export const HeldProposedSetAside: Story = {
  args: { work: { proposedWork: 'set-aside' } },
  play: async ({ canvasElement }) => {
    const now = await findNowBlock(canvasElement);
    await expect(
      await within(now).findByText(/Agent proposes: Stash 3 files/, {}, wait),
    ).toBeVisible();
    const primary = await within(now).findByRole('button', { name: 'Stash & suspend…' }, wait);
    await waitFor(() => expect(primary).toBeEnabled(), wait);
    await expect(within(now).queryByRole('button', { name: 'Confirm and suspend' })).toBeNull();
  },
};

/** The proposed set-aside, its confirmation opened from the primary. */
export const HeldProposedSetAsideDialog: Story = {
  args: { work: { proposedWork: 'set-aside' } },
  play: async ({ canvasElement }) => {
    const now = await findNowBlock(canvasElement);
    const primary = await within(now).findByRole('button', { name: 'Stash & suspend…' }, wait);
    await waitFor(() => expect(primary).toBeEnabled(), wait);
    await userEvent.click(primary);
    const dialog = await within(document.body).findByRole('alertdialog', {}, wait);
    await expect(within(dialog).getByRole('button', { name: 'Stash & suspend' })).toBeVisible();
  },
};

/** The owner overrides the proposal: `⋯` offers Commit & suspend and Discard, not the proposal. */
export const HeldProposalOverride: Story = {
  args: { work: { proposedWork: 'set-aside' } },
  play: async ({ canvasElement }) => {
    const menu = await openRowMenu(canvasElement);
    const commit = await within(menu).findByRole('menuitem', { name: 'Commit & suspend' });
    const discard = within(menu).getByRole('menuitem', { name: 'Discard & suspend…' });
    // The menu fades in; wait until it has finished opening.
    await waitFor(() => expect(commit).toBeVisible(), wait);
    await expect(discard).toBeVisible();
    await expect(within(menu).queryByRole('menuitem', { name: 'Stash & suspend…' })).toBeNull();
  },
};

/** The agent proposed to discard its work: preselected, still its destructive confirmation. */
export const HeldProposedDiscard: Story = {
  args: { work: { proposedWork: 'discard' } },
  play: async ({ canvasElement }) => {
    const now = await findNowBlock(canvasElement);
    await expect(
      await within(now).findByText(
        /Agent proposes: Discard 3 files, deleted when the specification closes/,
        {},
        wait,
      ),
    ).toBeVisible();
    await expect(
      await within(now).findByRole('button', { name: 'Discard & suspend…' }, wait),
    ).toBeVisible();
  },
};

/** The proposed set-aside in Polish. */
export const HeldProposedSetAsidePolish: Story = {
  args: { locale: 'pl', work: { proposedWork: 'set-aside' } },
  play: async ({ canvasElement }) => {
    const now = await findNowBlock(canvasElement);
    await expect(
      await within(now).findByText(/Agent proponuje: Stash \(3 pliki\)/, {}, wait),
    ).toBeVisible();
  },
};
