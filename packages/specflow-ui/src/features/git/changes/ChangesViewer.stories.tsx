import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, userEvent, waitFor, within } from 'storybook/test';
import { ChangesViewerFixture } from './ChangesViewer.stories-support';
import {
  DENIED_SHA,
  EMPTY_SHA,
  HUGE_SHA,
  LARGE_SHA,
  NOT_FOUND_SHA,
  PROGRAM_SHA,
  RECORDS_SHA,
  STATES_SHA,
  STRESS_SHA,
  UNAVAILABLE_SHA,
} from './fixtures.stories-support';
import { updateChangesViewerPreferences } from './toolbar/viewerPreferences';

/*
 * The Changes viewer (#418) in a real workspace, opened as a Session opens it (a tab where it
 * splits, pushed on a phone), against an in-memory Runtime: the
 * three Program.cs commit, a 140-file commit with Jump to file, every file state, the loading
 * skeletons, every commit state and a phone stress case. The hosts' entry points are stories of
 * their own screens.
 */
const meta = {
  title: 'SpecFlow/Git/Changes viewer',
  component: ChangesViewerFixture,
  parameters: { layout: 'fullscreen' },
  args: { sha: PROGRAM_SHA, locale: 'en' },
  argTypes: {
    locale: { control: 'inline-radio', options: ['en', 'pl'] },
    theme: { control: 'inline-radio', options: [undefined, 'dark', 'light'] },
    delayMs: { control: 'number' },
  },
  globals: { viewport: { value: 'desktop1440', isRotated: false } },
} satisfies Meta<typeof ChangesViewerFixture>;
export default meta;
type Story = StoryObj<typeof meta>;

const phone = { viewport: { value: 'mobile1', isRotated: false } };

/** The viewer once its manifest is read. */
async function viewer(canvasElement: HTMLElement) {
  return waitFor(
    () => {
      const found = canvasElement.querySelector<HTMLElement>('[data-changes-viewer]');
      if (!found?.querySelector('[data-changes-list]')) {
        throw new Error('The viewer has not read its commit yet');
      }

      return found;
    },
    { timeout: 5000 },
  );
}

const headers = (root: HTMLElement) =>
  [...root.querySelectorAll<HTMLElement>('[data-changes-file-toggle]')].map(
    (toggle) => toggle.getAttribute('aria-expanded') === 'true',
  );

/** Three Program.cs files and two SpecFlow records: every card expanded, the records closed. */
export const ProgramCs: Story = {
  tags: ['contract'],
  play: async ({ canvasElement }) => {
    const root = await viewer(canvasElement);
    const view = within(root);
    await expect(view.getAllByText('Implementation · attempt 2').length).toBeGreaterThan(0);
    await expect(view.getByRole('button', { name: '5 files, jump to file' })).toBeVisible();
    await waitFor(() => expect(root.querySelectorAll('.diff-line').length).toBeGreaterThan(0));
    await expect(headers(root)).toEqual([true, true, true]);
    await expect(
      root.querySelector('[data-changes-records]')?.getAttribute('data-changes-records'),
    ).toBe('closed');
    await userEvent.click(view.getByRole('button', { name: 'Collapse all' }));
    await expect(headers(root)).toEqual([false, false, false]);
    await userEvent.click(view.getByRole('button', { name: 'Expand all' }));
    await expect(headers(root)).toEqual([true, true, true]);

    // A file's ⋯ is a native button: its click, and so Enter and Space, open the file menu.
    const page = within(canvasElement.ownerDocument.body);
    const fileMenu = view.getAllByRole('button', { name: 'File actions' })[0]!;
    for (const key of ['{Enter}', ' ']) {
      fileMenu.focus();
      await userEvent.keyboard(key);
      await expect(await page.findByRole('menu')).toBeVisible();
      await userEvent.keyboard('{Escape}');
      await waitFor(() => expect(page.queryByRole('menu')).toBeNull());
      await waitFor(() => expect(fileMenu).toHaveFocus());
    }

    await userEvent.click(fileMenu);
    await expect(await page.findByRole('menu')).toBeVisible();
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(page.queryByRole('menu')).toBeNull());
  },
};

/** 140 files: only the first card expanded; Jump to file finds a Program.cs and opens it. */
export const LargeCommit: Story = {
  tags: ['contract'],
  args: { sha: LARGE_SHA },
  play: async ({ canvasElement }) => {
    const root = await viewer(canvasElement);
    const view = within(root);
    await expect(headers(root).filter(Boolean)).toHaveLength(1);
    await userEvent.click(view.getByRole('button', { name: '140 files, jump to file' }));
    const picker = within(await within(document.body).findByRole('dialog'));
    await userEvent.type(picker.getByRole('searchbox'), 'Orders.Api/Program');
    await userEvent.click(await picker.findByRole('button', { name: /Program\.cs/ }));
    const chosen = 'src/Modules/Orders/NEvo.Orders.Api/Program.cs';
    await waitFor(() =>
      expect(
        root.querySelector(`[data-changes-file-toggle="${chosen}"]`)?.getAttribute('aria-expanded'),
      ).toBe('true'),
    );
    // The jump lands the card under the toolbar once its diff is read (the checks run after it).
    const card = root.querySelector<HTMLElement>(`[data-changes-card="${chosen}"]`);
    await waitFor(() => expect(card?.querySelector('.diff-line')).toBeTruthy());
    await waitFor(() => {
      const toolbar = root.querySelector('[data-changes-toolbar]')?.getBoundingClientRect();
      const top = card?.getBoundingClientRect().top ?? 0;

      return expect(Math.abs(top - (toolbar?.bottom ?? 0))).toBeLessThanOrEqual(2);
    });
    // Back to the top for the accessibility checks: axe counts the card scrolled under the sticky
    // toolbar as a partly hidden touch target.
    root.scrollTop = 0;
    await waitFor(() => expect(root.scrollTop).toBe(0));
  },
};

/**
 * 140 files: Jump to file to a file far down the list, whose card was never mounted (past the first
 * 100 headers) nor rendered, reads it, brings it under the toolbar and focuses it.
 */
export const LargeCommitJumpFar: Story = {
  tags: ['contract'],
  args: { sha: LARGE_SHA },
  play: async ({ canvasElement }) => {
    const root = await viewer(canvasElement);
    const view = within(root);
    const chosen = 'src/Modules/Search/NEvo.Search.Application/Commands.cs';
    await expect(root.querySelector(`[data-changes-card="${chosen}"]`)).toBeNull();
    await userEvent.click(view.getByRole('button', { name: '140 files, jump to file' }));
    const picker = within(await within(document.body).findByRole('dialog'));
    await userEvent.type(picker.getByRole('searchbox'), 'Search.Application/Commands');
    await userEvent.click(await picker.findByRole('button', { name: /Commands\.cs/ }));
    const card = await waitFor(() => {
      const found = root.querySelector<HTMLElement>(`[data-changes-card="${chosen}"]`);
      if (!found) {
        throw new Error('The chosen card is not mounted yet');
      }

      return found;
    });
    await waitFor(() => expect(card.querySelector('.diff-line')).toBeTruthy());
    await waitFor(() =>
      expect(canvasElement.ownerDocument.activeElement).toBe(
        root.querySelector(`[data-changes-file-toggle="${chosen}"]`),
      ),
    );
    await waitFor(() => {
      const toolbar = root.querySelector('[data-changes-toolbar]')?.getBoundingClientRect();
      const top = card.getBoundingClientRect().top;

      return expect(Math.abs(top - (toolbar?.bottom ?? 0))).toBeLessThanOrEqual(2);
    });
    root.scrollTop = 0;
    await waitFor(() => expect(root.scrollTop).toBe(0));
  },
};

/**
 * 5 040 files (the 140 under 36 roots): the benchmark's commit
 * (tools/benchmarks/changes-viewer). No play and no tags: the test runs and Chromatic skip it.
 */
export const HugeCommit: Story = {
  args: { sha: HUGE_SHA },
};

/**
 * 140 files on a phone with Wrap off: a diff scrolled sideways, unmounted far from the viewport and
 * rendered again on the way back, is where the reader left it (the renderer window).
 */
export const SidewaysScrollAfterRemount: Story = {
  tags: ['contract'],
  args: { sha: LARGE_SHA },
  globals: phone,
  play: async ({ canvasElement }) => {
    const root = await viewer(canvasElement);
    // The list scrolls with the page that holds the viewer on a phone.
    let list: HTMLElement | null = root;
    while (list && !['auto', 'scroll'].includes(getComputedStyle(list).overflowY)) {
      list = list.parentElement;
    }

    const page = list ?? root;
    // Wrap lines is in the phone's ⋯ menu; the stored preference is what it changes.
    updateChangesViewerPreferences({ wrapNarrow: false });
    try {
      // Open the next cards too: one of their diffs is wider than the phone.
      for (const toggle of [
        ...root.querySelectorAll<HTMLElement>('[data-changes-file-toggle]'),
      ].slice(1, 6)) {
        await userEvent.click(toggle);
      }

      const path = await waitFor(
        () => {
          const wide = [...root.querySelectorAll<HTMLElement>('.diff-table-scroll-container')].find(
            (candidate) => candidate.scrollWidth > candidate.clientWidth + 40,
          );
          const card = wide?.closest<HTMLElement>('[data-changes-card]');
          if (!card) {
            throw new Error('No rendered diff scrolls sideways yet');
          }

          return card.dataset.changesCard!;
        },
        { timeout: 5000 },
      );
      const scroller = () =>
        root.querySelector<HTMLElement>(
          `[data-changes-card="${path}"] .diff-table-scroll-container`,
        );
      scroller()!.scrollLeft = 40;
      await waitFor(() => expect(scroller()!.scrollLeft).toBe(40));
      // Two frames: the diff hears its scroll event before it is unmounted.
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));

      page.scrollTop = page.scrollHeight;
      await waitFor(() => expect(scroller()).toBeNull(), { timeout: 5000 });
      page.scrollTop = 0;
      await waitFor(() => expect(scroller()?.scrollLeft).toBe(40), { timeout: 5000 });
    } finally {
      page.scrollTop = 0;
      updateChangesViewerPreferences({ wrapNarrow: true });
    }
  },
};

export const LargeCommitPhone: Story = {
  tags: ['visual'],
  args: { sha: LARGE_SHA },
  globals: phone,
};

/** Every file state of changes-viewer.md "States" in one commit. */
export const FileStates: Story = {
  tags: ['contract'],
  args: { sha: STATES_SHA },
  play: async ({ canvasElement }) => {
    const root = await viewer(canvasElement);
    const view = within(root);
    await expect(
      await view.findByText(/Binary file, no text diff\. 12 kB → 14 kB\./),
    ).toBeVisible();
    await expect(view.getByText('Only the file mode changed: 100644 → 100755.')).toBeVisible();
    await expect(view.getByText(/This diff is large: 4,210 lines changed\./)).toBeVisible();
    await expect(
      await view.findByText('The diff of this file could not be loaded.', undefined, {
        timeout: 5000,
      }),
    ).toBeVisible();
  },
};

/** The patches never answer: expanded cards keep skeletons at their expected heights. */
export const LoadingPatches: Story = {
  tags: ['visual'],
  args: { holdPatches: true },
};

/** The manifest never answers: the controls show with Jump to file disabled, five header skeletons. */
export const LoadingManifest: Story = {
  tags: ['visual'],
  args: { holdManifest: true },
};

export const CommitNotFound: Story = {
  tags: ['visual'],
  args: { sha: NOT_FOUND_SHA, locale: 'pl' },
};
export const RepositoryUnavailable: Story = {
  tags: ['visual'],
  args: { sha: UNAVAILABLE_SHA, locale: 'pl' },
};
export const NotAllowed: Story = { tags: ['visual'], args: { sha: DENIED_SHA, locale: 'pl' } };
export const EmptyCommit: Story = { tags: ['visual'], args: { sha: EMPTY_SHA, locale: 'pl' } };
/** Only SpecFlow records changed: the group is open, its cards collapsed. */
export const OnlyRecords: Story = { tags: ['visual'], args: { sha: RECORDS_SHA, locale: 'pl' } };

/** Phone, Polish: eight-folder paths, a 120-character title, work in progress, a 20 000-character line. */
export const PhoneStress: Story = {
  tags: ['visual'],
  args: { sha: STRESS_SHA, locale: 'pl' },
  globals: phone,
};

export const ProgramCsPhone: Story = {
  tags: ['visual'],
  args: { locale: 'pl' },
  globals: phone,
};

/**
 * The branch's own changes (#428 B4): a range pinned from the merge base to the branch's head. Its
 * identity names both ends, and each commit id copies on its own (⋯ in a pane).
 */
export const BranchChanges: Story = {
  tags: ['contract'],
  args: { range: 'branch' },
  play: async ({ canvasElement }) => {
    const root = await viewer(canvasElement);
    const view = within(root);
    await expect(view.getAllByText('Branch changes').length).toBeGreaterThan(0);
    await expect(
      root.querySelector('[data-changes-range="branch"]')?.textContent?.startsWith('base 3c1a2b4'),
    ).toBe(true);
  },
};

/** The integration branch's incoming changes: the same merge base, up to its head. */
export const IncomingChanges: Story = {
  tags: ['visual'],
  args: { range: 'incoming', locale: 'pl' },
};

/** A phone: the range in a row of its own, both commits copyable. */
export const BranchChangesPhone: Story = {
  tags: ['contract'],
  args: { range: 'branch' },
  globals: phone,
  play: async ({ canvasElement }) => {
    const root = await viewer(canvasElement);
    const view = within(root);
    await expect(view.getByRole('button', { name: 'Copy base commit id' })).toBeVisible();
    await expect(view.getByRole('button', { name: 'Copy head commit id' })).toBeVisible();
  },
};

export const IncomingChangesPhone: Story = {
  tags: ['visual'],
  args: { range: 'incoming', locale: 'pl' },
  globals: phone,
};
