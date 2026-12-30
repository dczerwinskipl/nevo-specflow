import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, userEvent, waitFor, within } from 'storybook/test';
import { API, ChangesSourceFixture } from './ChangesSources.stories-support';

/*
 * What the Repository page opens in the Changes viewer beside commits and ranges: the uncommitted
 * files, which can change while they are read, and the conflict of a merge.
 */
const meta = {
  title: 'SpecFlow/Git/Changes viewer sources',
  component: ChangesSourceFixture,
  parameters: { layout: 'fullscreen' },
  args: { show: 'uncommitted', locale: 'pl' },
  argTypes: {
    locale: { control: 'inline-radio', options: ['en', 'pl'] },
    theme: { control: 'inline-radio', options: [undefined, 'dark', 'light'] },
  },
  globals: { viewport: { value: 'desktop1440', isRotated: false } },
} satisfies Meta<typeof ChangesSourceFixture>;
export default meta;
type Story = StoryObj<typeof meta>;

const phone = { viewport: { value: 'mobile1', isRotated: false } };

export const Uncommitted: Story = { tags: ['visual'] };
export const UncommittedPhone: Story = { tags: ['visual'], globals: phone };

/** One file was written after the list was read: only its card says so, and Refresh reads it. */
export const FileWrittenSince: Story = {
  tags: ['contract'],
  args: { written: true, locale: 'en' },
  play: async ({ canvasElement }) => {
    const view = within(canvasElement);
    const line = await view.findByText('This file changed after the list was read.');
    await userEvent.click(within(line.parentElement!).getByRole('button', { name: 'Refresh' }));
    await waitFor(() =>
      expect(view.queryByText('This file changed after the list was read.')).toBeNull(),
    );
  },
};

/** The same, before Refresh. */
export const FileWrittenSincePhone: Story = { args: { written: true }, globals: phone };

export const RefreshFailed: Story = {
  args: { unreadable: true },
  play: async ({ canvasElement }) => {
    const view = within(canvasElement);
    await userEvent.click(await view.findByRole('button', { name: 'Odśwież' }));
    await waitFor(() =>
      expect(view.getByRole('status')).toHaveTextContent(/^Stan z .*, nie odświeżono$/),
    );
  },
};

/**
 * The narrowest pane with a long file count: the time is whole, the icon says that the refresh
 * failed, and Full width is in ⋯.
 */
export const RefreshFailedNarrow: Story = {
  tags: ['contract'],
  args: { unreadable: true, files: 128, paneWidth: 330 },
  play: async ({ canvasElement, args }) => {
    const polish = args.locale === 'pl';
    const view = within(canvasElement);
    await userEvent.click(
      await view.findByRole('button', { name: polish ? 'Odśwież' : 'Refresh' }),
    );
    const status = view.getByRole('status');
    await waitFor(() =>
      expect(status).toHaveTextContent(polish ? /nie odświeżono$/ : /not refreshed$/),
    );
    await expect(status.querySelector('svg')).toBeVisible();
    await expect(status.scrollWidth).toBeLessThanOrEqual(status.clientWidth);
    const toolbar = view.getByRole('toolbar');
    await expect(toolbar.scrollWidth).toBeLessThanOrEqual(toolbar.clientWidth);

    await userEvent.click(
      within(toolbar).getByRole('button', { name: polish ? 'Więcej akcji' : 'More actions' }),
    );
    await within(canvasElement.ownerDocument.body).findByRole('menuitemcheckbox', {
      name: polish ? 'Pełna szerokość' : 'Full width',
    });
    await userEvent.keyboard('{Escape}');
  },
};

export const RefreshFailedNarrowEnglish: Story = {
  tags: ['contract'],
  args: { ...RefreshFailedNarrow.args, locale: 'en' },
  play: RefreshFailedNarrow.play,
};

/** Twelve new files above the one being read take the list past 50: nothing collapses or moves. */
export const RefreshedPastTheLimit: Story = {
  tags: ['contract'],
  args: { files: 48, filesThen: 60 },
  play: async ({ canvasElement }) => {
    const view = within(canvasElement);
    const viewer = await waitFor(async () => {
      const element = canvasElement.querySelector<HTMLElement>('[data-changes-viewer]');
      await expect(element?.querySelector('[data-changes-card]')).toBeTruthy();

      return element!;
    });
    const READ = 'src/f040.ts';
    const card = () => viewer.querySelector(`[data-changes-card="${READ}"]`);
    const settled = () => new Promise((resolve) => setTimeout(resolve, 300));
    await waitFor(async () => {
      viewer.scrollTop = viewer.scrollHeight * (40.3 / 48);
      await expect(card()).toBeTruthy();
    });
    await settled();
    const toggle = card()!.querySelector<HTMLElement>('[data-changes-file-toggle]')!;
    toggle.focus({ preventScroll: true });
    const top = card()!.getBoundingClientRect().top;

    // Without the focus and the scroll a pointer would take.
    view.getByRole('button', { name: 'Odśwież' }).click();

    await view.findByText('60 plików');
    await settled();
    await expect(Math.abs(card()!.getBoundingClientRect().top - top)).toBeLessThan(2);
    await expect(document.activeElement).toBe(toggle);
    await expect(
      viewer.querySelector('[aria-expanded="false"][data-changes-file-toggle]'),
    ).toBeNull();
  },
};

/** The conflict that a merge would leave: each version under its name, no counts, never split. */
export const Conflict: Story = {
  tags: ['visual', 'contract'],
  args: { show: 'conflict' },
  play: async ({ canvasElement }) => {
    await waitFor(() =>
      expect(canvasElement.querySelectorAll('tr[data-conflict="heading"]')).toHaveLength(2),
    );
    const body = canvasElement.querySelector(`[data-changes-body="${API}"]`);
    await expect(body?.textContent).toContain('Twój branch');
    await expect(body?.textContent).not.toContain('>>>>>>>');
  },
};

export const ConflictPhone: Story = {
  tags: ['visual'],
  args: { show: 'conflict' },
  globals: phone,
};

/** An own version of 20 lines: both versions are whole. */
export const LongConflict: Story = {
  tags: ['contract'],
  args: { show: 'long-conflict' },
  play: async ({ canvasElement }) => {
    await waitFor(() =>
      expect(canvasElement.querySelectorAll('tr[data-conflict="heading"]')).toHaveLength(2),
    );
    await expect(canvasElement.querySelectorAll('tr[data-conflict="version"]')).toHaveLength(24);
  },
};

export const LongConflictPhone: Story = { args: { show: 'long-conflict' }, globals: phone };

/** The same file while the merge waits in the checkout. */
export const UnmergedFile: Story = { args: { show: 'unmerged' } };
export const BinaryConflict: Story = { args: { show: 'binary' } };
export const PullRequest: Story = { args: { show: 'pull' } };
export const PullRequestPhone: Story = { args: { show: 'pull' }, globals: phone };
export const NothingUncommitted: Story = { tags: ['visual'], args: { show: 'none' } };
/** A file behind a linked folder and a repository inside the checkout: listed, never opened. */
export const NotOpened: Story = { tags: ['visual'], args: { show: 'unread' } };
export const NotOpenedPhone: Story = { args: { show: 'unread' }, globals: phone };
export const FileGone: Story = { args: { show: 'gone' } };
export const FileGonePhone: Story = { args: { show: 'gone' }, globals: phone };
