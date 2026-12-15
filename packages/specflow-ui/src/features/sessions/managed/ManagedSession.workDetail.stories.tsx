import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, userEvent, waitFor, within } from 'storybook/test';
import { settleViewport } from '../../../test-support/viewportSettle.stories-support';
import { ManagedSession } from './ManagedSession';
import { fixtureSessionId } from './managedSession.stories-support';
import { workSummaryStatesApi } from './managedSession.fullSession.stories-support';
import { genericSpecLevelContext } from './context/sessionContextFixtures';
import { Environment, WIDE_VIEWPORT } from './managedSession.storyHelpers.stories-support';

/**
 * The composed Session screen's Work history -> ToolAction drill on the real `ManagedSession`
 * (secondary-navigation.md "Root tabs and local navigation"; full-session.md
 * "ToolAction detail (L4)"): Context is already the one tab of the split rail, so opening Work
 * history moves nothing; a ToolAction detail gets the detail header row (a `←` named "Wróć do:
 * Historia pracy · tura 3" followed by the action's own title + status line, shown once), never a breadcrumb trail, with the 36px rail
 * unmoved and the sections 20px apart; pretty-printed JSON
 * parameters are numbered while the Read tool's own `cat -n` output is shown verbatim without a
 * second gutter; a failure names itself next to its icon with its message. Mobile keeps its header
 * Back with no row under it. Same title as the other Managed Session groups; hidden `contract`.
 */
const meta = {
  title: 'SpecFlow/Screens/Managed Session',
  component: ManagedSession,
  parameters: { layout: 'fullscreen' },
  decorators: [
    (Story) => (
      <Environment>
        <Story />
      </Environment>
    ),
  ],
  args: {
    sessionId: fixtureSessionId,
    owner: 'work-detail-story',
    api: workSummaryStatesApi(),
    sessionContext: genericSpecLevelContext(),
  },
} satisfies Meta<typeof ManagedSession>;
export default meta;
type Story = StoryObj<typeof meta>;

const secondary = (canvasElement: HTMLElement) =>
  canvasElement.querySelector<HTMLElement>(
    '[data-workspace-surface="secondary"][data-workspace-active="true"]',
  ) ?? canvasElement.querySelector<HTMLElement>('[data-workspace-surface="secondary"]')!;

function railGeometry(canvasElement: HTMLElement) {
  const region = secondary(canvasElement);
  const rail = region.querySelector<HTMLElement>('[data-workspace-tab-rail]');
  const panel = region.querySelector<HTMLElement>('[role="tabpanel"]');
  if (!rail || !panel) {
    throw new Error('The split Secondary should show its tab rail and tab panel.');
  }

  const railRect = rail.getBoundingClientRect();

  return {
    railTop: railRect.top,
    railHeight: railRect.height,
    contentTop: panel.getBoundingClientRect().top,
  };
}

/** The third Turn's Work history tab: one tab per Turn, named by the Turn's position. */
const WORK_TAB = 'Historia pracy · tura 3';

const tabLabels = (canvasElement: HTMLElement) =>
  [...secondary(canvasElement).querySelectorAll('[role="tab"]')].map(
    (tab) => tab.querySelector('.sr-only')?.textContent,
  );

/** Opens one Turn's Work history from its Work block in the conversation (0-based block index). */
async function openTurnWork(canvasElement: HTMLElement, block: number) {
  await waitFor(() =>
    expect(canvasElement.querySelectorAll('[data-work-block]').length).toBeGreaterThan(block),
  );
  const button = canvasElement.querySelectorAll<HTMLElement>('[data-work-block] button')[block]!;
  await userEvent.click(button);
}

async function openAction(canvasElement: HTMLElement, title: string) {
  const row = await waitFor(() => {
    const match = [...secondary(canvasElement).querySelectorAll<HTMLElement>('button')].find(
      (button) => button.textContent?.startsWith(title),
    );
    if (!match) {
      throw new Error(`Work history should list "${title}".`);
    }

    return match;
  });
  await userEvent.click(row);
  await waitFor(() =>
    expect(
      within(secondary(canvasElement)).getByRole('heading', { level: 2, name: title }),
    ).toBeVisible(),
  );
}

export const WorkHistoryToolActionDetail: Story = {
  tags: ['contract'],
  globals: WIDE_VIEWPORT,
  play: async ({ canvasElement }) => {
    await settleViewport(1440, 900);
    // Context alone: already the one tab of the rail, with no close anywhere on it.
    await waitFor(() => expect(tabLabels(canvasElement)).toEqual(['Kontekst']));
    await expect(
      secondary(canvasElement).querySelector('button[aria-label^="Zamknij"]'),
    ).toBeNull();
    const before = railGeometry(canvasElement);
    await expect(before.railHeight).toBe(36);

    // Opening Work history adds a tab; the rail and the content start do not move.
    await openTurnWork(canvasElement, 2);
    await waitFor(() => expect(tabLabels(canvasElement)).toEqual(['Kontekst', WORK_TAB]));
    const after = railGeometry(canvasElement);
    await expect(after).toEqual(before);

    // One-level drill: the detail header row is Back (named after the parent) then the action's
    // own title and status, shown once; the rail does not move.
    await openAction(canvasElement, 'Read file package.json');
    const region = secondary(canvasElement);
    const detailRow = region.querySelector<HTMLElement>('[data-workspace-detail-header]')!;
    await expect(detailRow).not.toBeNull();
    await expect(region.querySelector('[data-workspace-breadcrumbs]')).toBeNull();
    const backButton = within(detailRow).getByRole('button', { name: `Wróć do: ${WORK_TAB}` });
    await expect(backButton.textContent).toBe('');
    await expect(detailRow.parentElement?.firstElementChild).toBe(detailRow);
    await expect(detailRow.closest('.scroll-area-viewport')).toBeNull();
    const title = within(detailRow).getByRole('heading', {
      level: 2,
      name: 'Read file package.json',
    });
    await expect(title.getBoundingClientRect().left).toBeGreaterThanOrEqual(
      backButton.getBoundingClientRect().right - 0.5,
    );
    await expect(tabLabels(canvasElement)).toEqual(['Kontekst', WORK_TAB]);
    await expect(railGeometry(canvasElement)).toEqual(before);
    await expect(
      within(region).getAllByText('Read file package.json', { exact: true }),
    ).toHaveLength(1);

    // Header: success icon (state name for assistive technology), the duration; no clock range.
    const status = detailRow.querySelector<HTMLElement>('[data-tool-action-status]')!;
    await expect(status.querySelector('svg.text-status-success')).not.toBeNull();
    await expect(status.querySelector('.sr-only')?.textContent).toBe('Zakończono');
    const time = status.querySelector('time')!;
    await expect(time.textContent).toBe('200 ms');
    await expect(time.getAttribute('title')).toMatch(/^\d\d:\d\d:\d\d–\d\d:\d\d:\d\d$/);
    await expect(status.textContent).not.toContain('–');

    // JSON parameters numbered; the Read tool's own numbered output verbatim, no second gutter.
    const input = await within(region).findByRole('textbox', { name: 'Parametry' });
    const output = await within(region).findByRole('textbox', { name: 'Wynik' });
    await expect(input.closest('.cm-editor')!.querySelector('.cm-lineNumbers')).not.toBeNull();
    await expect(output.closest('.cm-editor')!.querySelector('.cm-gutters')).toBeNull();
    await expect(output.querySelector('.cm-line')!.textContent).toBe(
      "     1\timport { revision } from './revision-cache';",
    );
    await expect(region.scrollWidth).toBeLessThanOrEqual(region.clientWidth + 1);

    // Spacing: a clear, equal gap between the header and PARAMETRY and between PARAMETRY and the
    // response (measured from the header block / the previous section to the next section title).
    const headerBlock = title.parentElement!;
    const sections = [...region.querySelectorAll<HTMLElement>('section')];
    await expect(sections).toHaveLength(2);
    const sectionTitle = (section: HTMLElement) => section.querySelector('h3')!;
    const headerToParameters =
      sectionTitle(sections[0]!).getBoundingClientRect().top -
      headerBlock.getBoundingClientRect().bottom;
    const parametersToResponse =
      sectionTitle(sections[1]!).getBoundingClientRect().top -
      sections[0]!.getBoundingClientRect().bottom;
    await expect(headerToParameters).toBeGreaterThanOrEqual(16);
    await expect(parametersToResponse).toBeGreaterThanOrEqual(16);
    await expect(Math.abs(headerToParameters - parametersToResponse)).toBeLessThanOrEqual(1);

    // Back returns to the Work history root of the same tab.
    await userEvent.click(backButton);
    await waitFor(() =>
      expect(secondary(canvasElement).querySelector('[data-workspace-detail-header]')).toBeNull(),
    );
    await expect(tabLabels(canvasElement)).toEqual(['Kontekst', WORK_TAB]);
    await expect(railGeometry(canvasElement)).toEqual(before);
  },
};

export const FailedToolActionDetail: Story = {
  tags: ['contract'],
  globals: WIDE_VIEWPORT,
  play: async ({ canvasElement }) => {
    await settleViewport(1440, 900);
    await openTurnWork(canvasElement, 1);
    await openAction(canvasElement, 'Bash: pnpm test -- admission-race');
    const region = secondary(canvasElement);
    const status = region.querySelector<HTMLElement>('[data-tool-action-status]')!;
    // Not colour alone: the icon, the state in words, and the readable message below.
    await expect(status.querySelector('svg.text-status-danger')).not.toBeNull();
    await expect(status.textContent).toContain('Niepowodzenie');
    await expect(status.textContent).toContain('8,4 s');
    await expect(within(region).getByText('1 test failed.')).toBeVisible();
    await expect(region.querySelector('svg.text-status-success')).toBeNull();
  },
};

export const ToolActionDetailMobile: Story = {
  tags: ['contract'],
  globals: { viewport: { value: 'mobile1', isRotated: false } },
  play: async ({ canvasElement }) => {
    for (const width of [390, 360]) {
      await settleViewport(width, 844);
      await openTurnWork(canvasElement, 2);
      await openAction(canvasElement, 'Read file package.json');
      await settleViewport(width, 844);
      const region = secondary(canvasElement);
      // Mobile: the header's own Back; no detail header row, breadcrumbs or tab rail under it.
      await expect(region.querySelector('[data-workspace-detail-header]')).toBeNull();
      await expect(region.querySelector('[data-workspace-breadcrumbs]')).toBeNull();
      await expect(region.querySelector('[data-workspace-tab-rail]')).toBeNull();
      // Depth 2: the Back names the turn's Work history it returns to; depth 1 then returns to the chat.
      await expect(
        region.querySelector('button[aria-label="Wróć do: Historia pracy · tura 3"]'),
      ).not.toBeNull();
      await expect(region.scrollWidth).toBeLessThanOrEqual(region.clientWidth + 1);
      await userEvent.click(
        region.querySelector<HTMLElement>('button[aria-label="Wróć do: Historia pracy · tura 3"]')!,
      );
      await waitFor(() =>
        expect(
          within(secondary(canvasElement)).queryByRole('heading', {
            level: 2,
            name: 'Read file package.json',
          }),
        ).toBeNull(),
      );
      await userEvent.click(
        secondary(canvasElement).querySelector<HTMLElement>('button[aria-label="Wróć do: Sesja"]')!,
      );
      await waitFor(() =>
        expect(
          canvasElement.querySelector(
            '[data-workspace-surface="secondary"][data-workspace-active="true"]',
          ),
        ).toBeNull(),
      );
    }
  },
};

/**
 * Owner, PR 169: the "Show every operation" toggle in the Work header is the icon with its words on
 * a wide (desktop) header and the icon alone on a phone, a neutral (ghost) control, never the filled
 * primary look; it stays in the header, with no segmented switch in the content. Checked on the
 * composed screen, where Work history opens as a tab beside Context at a real desktop width (a
 * lone panel of the Work history harness stays at the 330 px minimum, below the header's
 * breakpoint for words).
 */
export const DetailedToggleByWidth: Story = {
  tags: ['contract'],
  globals: WIDE_VIEWPORT,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const toggle = () => canvas.getByRole('button', { name: 'Pokaż każdą operację' });

    await settleViewport(1440, 900);
    await openTurnWork(canvasElement, 2);
    await waitFor(() => expect(toggle()).toBeVisible());
    // Desktop: the words are shown beside the icon, and the control is not the primary fill (the
    // pressed state's accent tint, `aria-pressed:bg-action-primary/15`, is not a fill).
    await expect(toggle()).toHaveTextContent('Pokaż każdą operację');
    await expect(toggle()).toHaveAttribute('aria-pressed', 'false');
    await expect(toggle().className.split(/\s+/)).not.toContain('bg-action-primary');
    await userEvent.click(toggle());
    await waitFor(() => expect(toggle()).toHaveAttribute('aria-pressed', 'true'));
    await userEvent.click(toggle());

    await settleViewport(375, 812);
    // Phone: the icon alone, named for assistive technology by the same words.
    await waitFor(() => expect(toggle()).toBeVisible());
    await expect(toggle()).not.toHaveTextContent('Pokaż każdą operację');
    const bounds = toggle().getBoundingClientRect();
    await expect(bounds.right).toBeLessThanOrEqual(375);
    await expect(bounds.width).toBeLessThanOrEqual(40);
  },
};
