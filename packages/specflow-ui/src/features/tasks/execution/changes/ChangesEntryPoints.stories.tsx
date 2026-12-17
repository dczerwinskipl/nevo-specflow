import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, userEvent, waitFor, within } from 'storybook/test';
import { expectScrollMemoryCoverage, secondaryScrollMemoryPanel } from '@nevo/ui/testing';
import {
  NARROW_VIEWPORT,
  WIDE_VIEWPORT,
} from '../../../sessions/managed/managedSession.storyHelpers.stories-support';
import { PROGRAM_SHA, UNAVAILABLE_SHA } from '../../../git/changes/fixtures.stories-support';
import { SessionEntryHost, TaskEntryHost } from './changesEntryPoints.stories-support';

/*
 * Where the Changes viewer (#418) opens from, in the real screens with an in-memory Runtime: the
 * Session's hand-off record (a root tab beside the conversation, pushed on a phone), the Session
 * Context's Changes, the Task history (pushed over it) and Now (replacing the Secondary). The
 * viewer's own states are the Changes viewer's stories.
 */
interface Args {
  readonly host: 'session' | 'task';
  readonly locale: 'en' | 'pl';
  /** Session host: the attempt's commit; `none` when it committed nothing. */
  readonly sha?: string;
  /** Session host: the Task's workflow history cannot be read. */
  readonly historyUnreadable?: boolean;
}

function EntryPoints({ host, locale, sha, historyUnreadable }: Args) {
  return host === 'task' ? (
    <TaskEntryHost locale={locale} />
  ) : (
    <SessionEntryHost
      locale={locale}
      {...(sha && sha !== 'none' ? { sha } : {})}
      {...(historyUnreadable ? { historyUnreadable } : {})}
    />
  );
}

const meta = {
  title: 'SpecFlow/Screens/Changes entry points',
  component: EntryPoints,
  parameters: { layout: 'fullscreen', chromatic: { disableSnapshot: true } },
  args: { host: 'session', locale: 'en', sha: PROGRAM_SHA },
  argTypes: {
    host: { control: 'inline-radio', options: ['session', 'task'] },
    locale: { control: 'inline-radio', options: ['en', 'pl'] },
    sha: { control: 'select', options: [PROGRAM_SHA, UNAVAILABLE_SHA, 'none'] },
  },
  globals: WIDE_VIEWPORT,
} satisfies Meta<typeof EntryPoints>;
export default meta;
type Story = StoryObj<typeof meta>;

const VIEW_CHANGES = /View changes|Pokaż zmiany/;

/** The viewer once it read its commit. */
async function viewerShown(canvasElement: HTMLElement) {
  return waitFor(
    () => {
      const viewer =
        canvasElement.ownerDocument.querySelector<HTMLElement>('[data-changes-viewer]');
      if (!viewer?.querySelector('[data-changes-list]')) {
        throw new Error('The viewer has not read its commit yet');
      }

      return viewer;
    },
    { timeout: 10000 },
  );
}

async function pressViewChanges(canvasElement: HTMLElement, index = 0) {
  const canvas = within(canvasElement);
  const actions = await canvas.findAllByRole('button', { name: VIEW_CHANGES }, { timeout: 10000 });
  await userEvent.click(actions[index]!);
}

/** The Session after its agent committed: the record ends in "View changes ›"; Context lists it. */
export const SessionConversation: Story = {};

/** The Task's history cannot be read: Context's Changes warns instead of disappearing. */
export const SessionHistoryUnreadable: Story = { args: { historyUnreadable: true } };

/** The Full Task page: Now's Last completed and Last hand-off offer View changes. */
export const TaskPage: Story = { args: { host: 'task' } };

/**
 * The hand-off record's View changes opens the commit's root tab "Changes · 37ca67b" beside the
 * conversation, opened wide; pressing it again activates the same tab.
 */
export const SessionOpensChanges: Story = {
  play: async ({ canvasElement }) => {
    await pressViewChanges(canvasElement);
    await viewerShown(canvasElement);
    // Every vertical scroller of the tab is remembered by the workspace or opted out.
    expectScrollMemoryCoverage(secondaryScrollMemoryPanel(canvasElement.ownerDocument));
    const tabs = () => within(canvasElement).getAllByRole('tab', { name: /Changes · 37ca67b/ });
    await waitFor(() => expect(tabs()).toHaveLength(1));
    await pressViewChanges(canvasElement);
    await waitFor(() => expect(tabs()).toHaveLength(1));
  },
};

/** Full width hides the conversation; the tab strip and the viewer take the workspace. */
export const SessionFullWidth: Story = {
  play: async ({ canvasElement }) => {
    await pressViewChanges(canvasElement);
    const viewer = await viewerShown(canvasElement);
    await userEvent.click(within(viewer).getByRole('button', { name: 'Full width' }));
    await waitFor(() =>
      expect(within(viewer).getByRole('button', { name: 'Full width' })).toHaveAttribute(
        'aria-pressed',
        'true',
      ),
    );
  },
};

/** Phone: the viewer is pushed over the conversation; Back returns to it. */
export const SessionPhone: Story = {
  args: { locale: 'pl' },
  globals: NARROW_VIEWPORT,
  play: async ({ canvasElement }) => {
    await pressViewChanges(canvasElement);
    await viewerShown(canvasElement);
  },
};

/** The commit cannot be read: the viewer opened from the record says so, with Retry. */
export const SessionCommitUnavailable: Story = {
  args: { sha: UNAVAILABLE_SHA },
  play: async ({ canvasElement }) => {
    await pressViewChanges(canvasElement);
    await within(canvasElement).findByRole('button', { name: 'Retry' }, { timeout: 10000 });
  },
};

/** The attempt committed nothing: no View changes in the record and no Context Changes. */
export const SessionWithoutCommit: Story = {
  args: { sha: 'none' },
  play: async ({ canvasElement }) => {
    await waitFor(
      () =>
        expect(canvasElement.ownerDocument.querySelector('[data-handoff-record]')).not.toBeNull(),
      { timeout: 10000 },
    );
    await expect(within(canvasElement).queryByRole('button', { name: VIEW_CHANGES })).toBeNull();
  },
};

/** Task history: View changes pushes the viewer over the history, opened wide. */
export const TaskHistoryPush: Story = {
  args: { host: 'task' },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(
      await canvas.findByRole('button', { name: 'Task history' }, { timeout: 10000 }),
    );
    const history = await waitFor(
      () => {
        const found = canvasElement.ownerDocument.querySelector<HTMLElement>(
          '[data-attempt-committed] [data-view-changes]',
        );
        if (!found) {
          throw new Error('No committed attempt in the history yet');
        }

        return found;
      },
      { timeout: 10000 },
    );
    // The history (which restores its own position) and then the viewer pushed over it.
    expectScrollMemoryCoverage(secondaryScrollMemoryPanel(canvasElement.ownerDocument));
    await userEvent.click(history);
    await viewerShown(canvasElement);
    expectScrollMemoryCoverage(secondaryScrollMemoryPanel(canvasElement.ownerDocument));
  },
};

/**
 * Task history: a changed file's name (not a document's) pushes the viewer opened at that file, its
 * header under the toolbar with focus.
 */
export const TaskHistoryFileOpensChanges: Story = {
  args: { host: 'task' },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(
      await canvas.findByRole('button', { name: 'Task history' }, { timeout: 10000 }),
    );
    await userEvent.click(
      await canvas.findByRole('button', { name: /changed files/ }, { timeout: 10000 }),
    );
    await userEvent.click(await canvas.findByRole('button', { name: 'refresh.test.ts src/auth' }));
    const viewer = await viewerShown(canvasElement);
    await waitFor(() =>
      expect(canvasElement.ownerDocument.activeElement).toBe(
        viewer.querySelector('[data-changes-file-toggle="src/auth/refresh.test.ts"]'),
      ),
    );
  },
};

/** Now: Last completed's View changes (its first link) replaces the Secondary with the viewer. */
export const NowOpensChanges: Story = {
  args: { host: 'task' },
  play: async ({ canvasElement }) => {
    await pressViewChanges(canvasElement);
    await viewerShown(canvasElement);
  },
};
