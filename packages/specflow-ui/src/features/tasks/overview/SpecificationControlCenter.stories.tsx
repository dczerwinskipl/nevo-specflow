import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, userEvent, waitFor, within } from 'storybook/test';
import {
  createFixtureAgentNotesApi,
  mixedNoteEntries,
} from '../../notes/page/noteEntries.stories-support';
import type { SessionListPage } from '@nevo/specflow-contracts/sessions';
import { ControlCenterApp } from './ControlCenterApp.stories-support';

const meta = {
  title: 'SpecFlow/Screens/Specification control center',
  component: ControlCenterApp,
  parameters: { layout: 'fullscreen' },
  args: { scenario: 'waiting', page: 'overview' },
  argTypes: {
    scenario: {
      control: 'select',
      options: [
        'waiting',
        'changes-requested',
        'blocked',
        'stuck',
        'empty',
        'completed',
        'abandoned',
        'no-task-workflow',
      ],
    },
    page: {
      control: 'inline-radio',
      options: ['overview', 'tasks', 'tasks-blocking', 'tasks-waiting'],
    },
  },
} satisfies Meta<typeof ControlCenterApp>;
export default meta;
type Story = StoryObj<typeof meta>;
const wait = { timeout: 5000 };

/** The shared Feedback view, once it is open (a Secondary screen). */
async function feedbackView() {
  return waitFor(() => {
    const view = document.body.querySelector<HTMLElement>('[data-feedback-view]');
    if (!view) {
      throw new Error('the Feedback view is not open yet');
    }

    return view;
  }, wait);
}

/**
 * Waiting for tasks, read without recent results: Now with the step and Task progress, its
 * attention items as Needs you rows and the Last hand-off (an approved breakdown: the step, the
 * agent and when one line each, what it committed, View feedback), then Sessions and Tasks. View
 * feedback opens the one Feedback view directly: no preview, no second step through the Activity
 * history.
 */
export const Default: Story = {
  play: async ({ canvasElement }) => {
    const handoff = await within(canvasElement).findByRole(
      'heading',
      { name: 'Last hand-off' },
      wait,
    );
    const block = handoff.closest<HTMLElement>('[data-now-handoff]')!;
    await expect(within(block).getByText('Breakdown approved')).toBeVisible();
    await expect(
      await within(block).findByText('Work committed · 05f9d80', {}, wait),
    ).toBeVisible();
    await expect(within(block).queryByText(/No gaps or conflicts/)).toBeNull();
    await userEvent.click(within(block).getByRole('button', { name: 'View feedback' }));
    const view = await feedbackView();
    await expect(within(view).getByRole('heading', { name: 'Review the breakdown' })).toBeVisible();
    await expect(within(view).getByText('Breakdown approved')).toBeVisible();
    await expect(within(view).getByText(/^Attempt 1 · /)).toBeVisible();
    await expect(within(view).getByText(/Logout clears both the access/)).toBeVisible();
  },
};

/**
 * The groups the Overview summarises by count (Done, Cancelled) are groups like the others: the
 * banded header with its count, collapsed by default, opening in place to the Tasks page's rows
 * (owner, 2026-11-30); never a bare link.
 */
async function checkTerminalGroups(canvasElement: HTMLElement) {
  const summary = await waitFor(() => {
    const section = canvasElement.querySelector<HTMLElement>('[data-summary-group="done"]');
    if (!section) {
      throw new Error('the Done group is not rendered yet');
    }

    return section;
  }, wait);
  const header = summary.querySelector<HTMLElement>('[data-spec-section-header]')!;
  await expect(getComputedStyle(header).backgroundColor).not.toBe('rgba(0, 0, 0, 0)');
  const toggle = within(header).getByRole('button', { name: 'Expand Done section' });
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await expect(summary.querySelector('[data-row-task]')).toBeNull();
  await expect(within(summary).queryByRole('link', { name: /^Done \d/ })).toBeNull();
  await userEvent.click(toggle);
  await waitFor(() => expect(summary.querySelector('[data-row-task]')).not.toBeNull(), wait);
  await expect(
    within(header).getByRole('button', { name: 'Collapse Done section' }),
  ).toHaveAttribute('aria-expanded', 'true');
}

export const TerminalGroups: Story = {
  tags: ['contract', '!autodocs'],
  play: async ({ canvasElement }) => checkTerminalGroups(canvasElement),
};
export const TerminalGroupsMobile: Story = {
  tags: ['contract', '!autodocs'],
  globals: { viewport: { value: 'mobile1', isRotated: false } },
  play: async ({ canvasElement }) => checkTerminalGroups(canvasElement),
};

/**
 * The review requested changes: the breakdown is ready to start again and the Last hand-off is
 * marked in the attention tone; its feedback is one View feedback away, never previewed.
 */
export const ChangesRequested: Story = {
  args: { scenario: 'changes-requested' },
  play: async ({ canvasElement }) => {
    const handoff = await within(canvasElement).findByRole(
      'heading',
      { name: 'Last hand-off' },
      wait,
    );
    const block = handoff.closest<HTMLElement>('[data-now-handoff]')!;
    await expect(within(block).getByText('Changes requested')).toBeVisible();
    await expect(block.dataset.handoffTone).toBe('blocking');
    await expect(within(block).queryByText(/misses the token refresh path/)).toBeNull();
    await userEvent.click(within(block).getByRole('button', { name: 'View feedback' }));
    await expect(
      within(await feedbackView()).getByText(/misses the token refresh path/),
    ).toBeVisible();
  },
};

const capture = (args: Story['args']): Story => ({ tags: ['capture'], args });

export const Blocked = capture({ scenario: 'blocked' });
export const Stuck = capture({ scenario: 'stuck' });
export const Empty = capture({ scenario: 'empty' });
export const Completed = capture({ scenario: 'completed' });
export const Abandoned = capture({ scenario: 'abandoned' });
/** A Specification workflow that never produces Tasks: no Tasks summary. */
export const NoTaskWorkflow = capture({ scenario: 'no-task-workflow' });
export const TasksPage = capture({ page: 'tasks' });
/** Review tasks: only the Tasks blocking the Specification, with the clearable filter bar. */
export const TasksPageBlocking = capture({ scenario: 'stuck', page: 'tasks-blocking' });
/** The Overview's "N more in Waiting": only that group, with the clearable group filter. */
export const TasksPageGroup = capture({ page: 'tasks-waiting' });

/**
 * Agent notes (ADR 0031, 0032): the non-blocking observations agents recorded, after Tasks. The
 * preview shows the counts and at most three notes, open ones first; a row opens the note on the
 * Notes page. Without notes the section is absent (every other story).
 */
export const WithAgentNotes: Story = {
  args: { notes: createFixtureAgentNotesApi(mixedNoteEntries) },
  play: async ({ canvasElement }) => {
    const section = await within(canvasElement).findByRole('region', { name: 'Agent notes' }, wait);
    await expect(within(section).getByText('1 open · 4 total')).toBeVisible();
    await expect(within(section).getAllByRole('listitem')).toHaveLength(3);
    await expect(within(section).queryByRole('button', { name: 'Show details' })).toBeNull();
  },
};

/** The Session list reads the Task filter story sent, in order. */
const sessionQueries: (string | undefined)[] = [];

/**
 * The Sessions page from a Task's "All sessions" (spec §5.5): filtered to the Task by a removable
 * "Task: <title>" chip kept in the URL (`taskId`); removing it lists every Session again.
 */
export const SessionsFilteredByTask: Story = {
  args: {
    path: '/specs/sso/sessions?taskId=T-02',
    sessions: ({ taskId }) => {
      sessionQueries.push(taskId);

      return Promise.resolve({
        items: [
          {
            sessionId: taskId ? 'task-session' : 'any-session',
            title: taskId ? 'Implement the token exchange' : 'Review the breakdown',
            providerId: 'claude',
            providerTitle: 'Claude',
            readiness: 'ready',
            createdAt: '2026-12-10T08:00:00.000Z',
            updatedAt: '2026-12-10T09:00:00.000Z',
            lastActivityAt: '2026-12-10T09:00:00.000Z',
            association: { kind: 'specification', specId: 'sso', taskIds: taskId ? [taskId] : [] },
          },
        ],
      } as SessionListPage);
    },
  },
  beforeEach: () => {
    sessionQueries.length = 0;
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const chip = await canvas.findByText(
      'Task: Token exchange endpoint and session cookie',
      {},
      wait,
    );
    await expect(chip).toBeVisible();
    await expect(await canvas.findByText('Implement the token exchange', {}, wait)).toBeVisible();
    await expect(sessionQueries[0]).toBe('T-02');

    await userEvent.click(canvas.getByRole('button', { name: 'Show all sessions' }));
    await expect(await canvas.findByText('Review the breakdown', {}, wait)).toBeVisible();
    await expect(canvas.queryByText(/^Task: /)).toBeNull();
    await expect(sessionQueries.at(-1)).toBeUndefined();
  },
};
/** The Task-filtered Sessions page as it opens, for captures (the story above also clears it). */
export const SessionsFilteredByTaskOpen: Story = {
  tags: ['capture'],
  args: SessionsFilteredByTask.args,
};
