import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, userEvent, waitFor, within } from 'storybook/test';
import { GitWidgetFixture } from './GitWidget.stories-support';
import { settleViewport } from '../../test-support/viewportSettle.stories-support';

/*
 * The Repository block and the Commit panel (ADR 0029) on the real routed screens: the states of
 * the reviewed mock as refined by the owner review of 2026-11-30 (compact block, overlay side
 * panel, the shared tree of files).
 */
const meta = {
  title: 'SpecFlow/Git/Repository and Commit',
  component: GitWidgetFixture,
  parameters: { layout: 'fullscreen' },
  args: { git: 'clean' },
} satisfies Meta<typeof GitWidgetFixture>;
export default meta;
type Story = StoryObj<typeof meta>;

const wait = { timeout: 15000 };
const phone = { viewport: { value: 'mobile1', isRotated: false } };

async function repository(canvasElement: HTMLElement) {
  const heading = await within(canvasElement).findByRole('heading', { name: 'Repository' }, wait);

  return heading.closest('section')!;
}

async function openPanel(canvasElement: HTMLElement) {
  const block = await repository(canvasElement);
  await userEvent.click(within(block).getByRole('button', { name: 'Commit' }));

  return within(document.body).findByRole('dialog', { name: 'Commit changes' }, wait);
}

/** Everything committed: status, Branch and Base; no count, no blocker, no Commit. */
export const Clean: Story = {
  play: async ({ canvasElement }) => {
    const block = await repository(canvasElement);
    await expect(within(block).getByText('All changes committed')).toBeVisible();
    await expect(within(block).getByText('feature/nevo-3-single-sign-on')).toBeVisible();
    await expect(within(block).getByText('main')).toBeVisible();
    await expect(within(block).queryByRole('button', { name: 'Commit' })).toBeNull();
    // Nothing is blocked: no warning.
    await expect(block.querySelector('[data-repository-blocker]')).toBeNull();
  },
};

/** Seven files, some changed outside SpecFlow: the count, what is blocked, Commit. */
export const Uncommitted: Story = {
  args: { git: 'dirty' },
  play: async ({ canvasElement }) => {
    const block = await repository(canvasElement);
    await expect(await within(block).findByText('7 uncommitted files', {}, wait)).toBeVisible();
    // Whose they are, one muted line: only the kinds there are.
    await expect(block.querySelector('[data-repository-kinds]')).toHaveTextContent(
      '4 saved by SpecFlow · 3 changed outside SpecFlow',
    );
    await expect(
      within(block).getByText('Commit required to run with an agent and to close'),
    ).toBeVisible();
    await expect(within(block).queryByText('All changes committed')).toBeNull();
    await expect(within(block).getByRole('button', { name: 'Commit' })).toBeVisible();
    // Directly under Now, before Tasks (owner review 2026-12-01).
    const status = block.closest('[data-overview-status]')!;
    const above = status.previousElementSibling as HTMLElement;
    await expect(within(above).getByRole('region', { name: 'Now' })).toBeVisible();
    const tasks = within(canvasElement).getByRole('heading', { name: /^Tasks/ });
    await expect(
      block.compareDocumentPosition(tasks) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  },
};

export const UncommittedPhone: Story = {
  args: Uncommitted.args,
  globals: phone,
  play: async (context) => Uncommitted.play?.(context),
};

/** Only SpecFlow's own saves: Close is the only action that waits. */
export const SavedInSpecFlowOnly: Story = {
  args: { git: 'saved-only' },
  play: async ({ canvasElement }) => {
    const block = await repository(canvasElement);
    await expect(await within(block).findByText('4 uncommitted files', {}, wait)).toBeVisible();
    await expect(block.querySelector('[data-repository-kinds]')).toHaveTextContent(
      '4 saved by SpecFlow',
    );
    await expect(within(block).getByText('Commit required to close')).toBeVisible();
  },
};

/** Git off: no Repository block and no empty band. */
export const NoGit: Story = {
  args: { git: 'no-git' },
  play: async ({ canvasElement }) => {
    await within(canvasElement).findByRole('region', { name: 'Now' }, wait);
    await waitFor(() =>
      expect(within(canvasElement).queryByRole('heading', { name: 'Repository' })).toBeNull(),
    );
  },
};

/** The Task page: the same block, with a taken-over attempt's work. */
export const TaskPage: Story = {
  args: { git: 'task-page' },
  play: async ({ canvasElement }) => {
    const block = await repository(canvasElement);
    await expect(await within(block).findByText('3 uncommitted files', {}, wait)).toBeVisible();
    // The agent's work counts the files its attempt names (the take-over dialog lists the same).
    await expect(block.querySelector('[data-repository-kinds]')).toHaveTextContent(
      '2 by the agent · 1 changed outside SpecFlow',
    );
  },
};

export const TaskPagePhone: Story = {
  args: TaskPage.args,
  globals: phone,
  play: async (context) => TaskPage.play?.(context),
};

/** The Commit panel as it opens: every file chosen, the tree open, the prefilled message. */
export const CommitPanelOpen: Story = {
  args: { git: 'dirty' },
  play: async ({ canvasElement }) => {
    const panel = within(await openPanel(canvasElement));
    // Everything chosen: one count, the header's.
    await expect(panel.getByText('7 files')).toBeVisible();
    await expect(panel.queryByText('7 of 7')).toBeNull();
  },
};

/** The Commit panel: the tree of files, Select all with N of M, Find files, files saved together. */
export const CommitPanel: Story = {
  args: { git: 'dirty' },
  play: async ({ canvasElement }) => {
    const panel = within(await openPanel(canvasElement));
    await expect(panel.getByText('7 files')).toBeVisible();
    await expect(panel.getByRole('button', { name: 'Commit 7 files' })).toBeEnabled();
    // Files saved together travel together.
    await userEvent.click(panel.getByRole('checkbox', { name: /requirements\.md$/ }));
    await expect(panel.getByText('5 of 7')).toBeVisible();
    // A partial choice: "N of M" replaces the header's count.
    await expect(panel.queryByText('7 files')).toBeNull();
    await expect(panel.getByRole('checkbox', { name: /ux\.md$/ })).not.toBeChecked();
    // A folder chosen in part.
    await expect(
      panel.getByRole('checkbox', { name: /Choose every file in specs\/active\/single-sign-on/ }),
    ).toHaveAttribute('data-state', 'indeterminate');
    await userEvent.click(panel.getByRole('checkbox', { name: 'Select all' }));
    await expect(panel.getByText('7 files')).toBeVisible();
    await userEvent.click(panel.getByRole('checkbox', { name: 'Select all' }));
    await expect(panel.getByText('0 of 7')).toBeVisible();
    await expect(panel.getByRole('button', { name: /^Commit \d+ files?$/ })).toBeDisabled();
    // A folder chooses its files.
    await userEvent.click(panel.getByRole('checkbox', { name: /Choose every file in .*identity/ }));
    await expect(panel.getByText('2 of 7')).toBeVisible();
    await userEvent.type(panel.getByRole('searchbox', { name: 'Find files' }), 'navigation');
    await expect(panel.getByRole('checkbox', { name: /navigation\.ts$/ })).toBeVisible();
    await expect(panel.queryByRole('checkbox', { name: /overview\.md$/ })).toBeNull();
  },
};

export const CommitPanelPhone: Story = {
  args: { git: 'dirty' },
  globals: phone,
  play: async ({ canvasElement }) => {
    const panel = await openPanel(canvasElement);
    // Full screen on a phone.
    await waitFor(() =>
      expect(Math.abs(panel.getBoundingClientRect().width - window.innerWidth)).toBeLessThan(2),
    );
    const scope = within(panel);
    // No keyboard popping up: the panel opens on its title, not on Find files.
    await expect(scope.getByRole('searchbox', { name: 'Find files' })).not.toHaveFocus();
    // One way out: Back; no Cancel, no second close.
    await expect(scope.getByRole('button', { name: 'Back' })).toBeVisible();
    await expect(scope.queryByRole('button', { name: 'Cancel' })).toBeNull();
    await expect(scope.queryByRole('button', { name: 'Close' })).toBeNull();
    await expect(
      getComputedStyle(scope.getByRole('textbox', { name: 'Commit message' })).resize,
    ).toBe('none');
    await expect(scope.getByText('7 files')).toBeVisible();
    await expect(scope.queryByText('7 of 7')).toBeNull();
  },
};

/** 30 files: the list scrolls on its own; the find row and the footer stay. */
export const CommitPanel30Files: Story = {
  args: { git: 'commit-30' },
  play: async ({ canvasElement }) => {
    const panel = within(await openPanel(canvasElement));
    await expect(panel.getByText('30 files')).toBeVisible();
    await expect(panel.getByRole('button', { name: 'Commit 30 files' })).toBeVisible();
  },
};

/** 120 files: the same panel; nothing grows past the screen. */
export const CommitPanel120Files: Story = {
  args: { git: 'commit-120' },
  play: async ({ canvasElement }) => {
    const dialog = await openPanel(canvasElement);
    const panel = within(dialog);
    await expect(panel.getByText('120 files')).toBeVisible();
    await expect(panel.getByRole('button', { name: 'Commit 120 files' })).toBeVisible();
    await expect(dialog.getBoundingClientRect().bottom).toBeLessThanOrEqual(window.innerHeight + 1);
  },
};

export const CommitPanel120FilesPhone: Story = {
  args: CommitPanel120Files.args,
  globals: phone,
  play: async (context) => CommitPanel120Files.play?.(context),
};

/** Committing: the button says so and the form is disabled. */
export const Committing: Story = {
  args: { git: 'committing' },
  play: async ({ canvasElement }) => {
    const panel = within(await openPanel(canvasElement));
    await userEvent.click(panel.getByRole('button', { name: 'Commit 7 files' }));
    await expect(await panel.findByRole('button', { name: 'Committing…' })).toBeDisabled();
    await expect(panel.getByRole('textbox', { name: 'Commit message' })).toBeDisabled();
  },
};

/** A refusal: nothing was committed, the reason in plain words, files and message kept. */
export const CommitFailed: Story = {
  args: { git: 'commit-failed' },
  play: async ({ canvasElement }) => {
    const panel = within(await openPanel(canvasElement));
    await userEvent.click(panel.getByRole('button', { name: 'Commit 7 files' }));
    const alert = await panel.findByRole('alert', {}, wait);
    await expect(within(alert).getByText('Nothing was committed')).toBeVisible();
    await expect(alert).toHaveTextContent('A check in this repository refused the commit.');
    await expect(panel.getByText('7 files')).toBeVisible();
    await expect(panel.getByRole('button', { name: 'Try again' })).toBeEnabled();
  },
};

export const CommitFailedPhone: Story = {
  args: CommitFailed.args,
  globals: phone,
  play: async (context) => CommitFailed.play?.(context),
};

/**
 * Owner, 2026-12-01 (nevo-2): one document chosen and two get chosen. Adding `research.md`
 * registers it in `specification.yaml`, so they are committed together: both rows carry the link
 * mark and say so before any click, and a toggle of one visibly takes the other along, with one
 * short note saying why. The rule is unchanged; it is explained.
 */
export const CommitPanelFilesSavedTogether: Story = {
  args: { git: 'commit-registered' },
  play: async ({ canvasElement }) => {
    const dialog = await openPanel(canvasElement);
    const panel = within(dialog);
    const research = panel.getByRole('checkbox', { name: /research\.md$/ });
    const manifest = panel.getByRole('checkbox', { name: /specification\.yaml$/ });
    // Before the click: the link marks and the companion lines.
    await expect(dialog.querySelectorAll('[data-commit-link]')).toHaveLength(2);
    await expect(research).toHaveAccessibleDescription('Saved together with specification.yaml');
    await expect(manifest).toHaveAccessibleDescription(
      'Registers research.md in the specification',
    );
    // At the click: the other follows, tinted, and one note says why.
    await userEvent.click(research);
    await expect(research).not.toBeChecked();
    await expect(manifest).not.toBeChecked();
    await expect(manifest.closest('[data-commit-followed]')).not.toBeNull();
    await expect(dialog.querySelector('[data-commit-follow-note]')).toHaveTextContent(
      'specification.yaml is left out too: files saved together are committed together.',
    );
    await userEvent.click(manifest);
    await expect(research).toBeChecked();
    await expect(dialog.querySelector('[data-commit-follow-note]')).toHaveTextContent(
      'research.md is chosen too',
    );
    // An unrelated toggle replaces the note: nothing piles up.
    await userEvent.click(panel.getByRole('checkbox', { name: /oidc-federation\.ts$/ }));
    await expect(dialog.querySelector('[data-commit-follow-note]')).toBeNull();
  },
};

/** The same at 375 px: a path five folders deep keeps its names readable (compact indent). */
export const CommitPanelFilesSavedTogetherPhone: Story = {
  args: { git: 'commit-registered' },
  globals: phone,
  play: async ({ canvasElement }) => {
    await settleViewport(375, 667);
    const dialog = await openPanel(canvasElement);
    const deep = within(dialog).getByRole('checkbox', { name: /saml-assertion-consumer\.ts$/ });
    const row = deep.closest('div')!;
    const name = row.querySelector<HTMLElement>('label .truncate')!;
    // Five folders deep, the name still keeps a good part of a 375 px screen.
    await expect(name.getBoundingClientRect().width).toBeGreaterThanOrEqual(140);
    await expect(dialog.scrollWidth).toBeLessThanOrEqual(dialog.clientWidth + 1);
  },
};
