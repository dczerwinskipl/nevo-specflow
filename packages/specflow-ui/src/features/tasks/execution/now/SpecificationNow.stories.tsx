import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, userEvent, waitFor, within } from 'storybook/test';
import {
  SCENARIOS,
  SpecificationNowScreen,
  type Scenario,
} from './SpecificationNow.stories-support';
import { settleViewport } from '../../../../test-support/viewportSettle.stories-support';
import { pinStoryClock } from '../agent/agentAttempt.stories-support';

/*
 * The Specification Overview's NOW on the routed screen (`SpecificationNow.stories-support`): the
 * work groups at the wait step, the Specification's own step, and the commands of each row.
 */

const meta = {
  title: 'SpecFlow/Screens/Specification NOW',
  component: SpecificationNowScreen,
  tags: ['!autodocs'],
  parameters: { layout: 'fullscreen' },
  args: { scenario: 'parallel' },
  argTypes: {
    scenario: { control: 'select', options: Object.keys(SCENARIOS) },
    locale: { control: 'inline-radio', options: ['en', 'pl'] },
  },
} satisfies Meta<typeof SpecificationNowScreen>;
export default meta;
type Story = StoryObj<typeof meta>;
const wait = { timeout: 5000 };

const findGroup = (canvasElement: HTMLElement, name: string) =>
  within(canvasElement).findByRole('group', { name }, wait);
const rowsOf = (group: HTMLElement) => [...group.querySelectorAll<HTMLElement>('li[data-now-row]')];
const filled = (canvasElement: HTMLElement) =>
  [...canvasElement.querySelectorAll<HTMLButtonElement>('[data-workflow-now] button')].filter(
    (button) => button.className.includes('bg-action-primary'),
  );

const capture = (scenario: Scenario): Story => ({ tags: ['capture'], args: { scenario } });

/** Working, waiting for you and a result to confirm: the two that need you lead, in Needs you. */
export const ThreeParallel: Story = {
  tags: ['capture', 'contract'],
  args: { scenario: 'parallel' },
  play: async ({ canvasElement }) => {
    const needsYou = await findGroup(canvasElement, 'Needs you');
    // The work rows lead; the attention items (a Session's question, a context fix) follow.
    await expect(
      rowsOf(needsYou)
        .slice(0, 2)
        .map((row) => row.dataset.nowRow),
    ).toEqual(['waiting-for-owner', 'awaiting-confirmation']);
    const inProgress = await findGroup(canvasElement, 'In progress');
    await expect(within(inProgress).getByRole('button', { name: 'Stop agent' })).toBeVisible();
    // One primary: the first Needs you row's first command.
    await waitFor(() =>
      expect(filled(canvasElement).map((button) => button.textContent)).toEqual(['Open session']),
    );
  },
};
export const OneWorking = capture('one');
/**
 * An interrupted attempt offers Resume agent and Take over…; one whose outcome is unknown is in the
 * danger tone, and its Check outcome is the page's one primary.
 */
export const UnknownOutcome: Story = {
  tags: ['capture', 'contract'],
  args: { scenario: 'interrupted' },
  play: async ({ canvasElement }) => {
    const needsYou = await findGroup(canvasElement, 'Needs you');
    const unknown = needsYou.querySelector<HTMLElement>('li[data-now-row="outcome-unknown"]')!;
    await expect(unknown.querySelector('[data-now-row-state]')).toHaveClass('text-content-error');
    await expect(within(unknown).getByRole('button', { name: 'Check outcome' })).toBeVisible();
    const stopped = needsYou.querySelector<HTMLElement>('li[data-now-row="stopped"]')!;
    await expect(within(stopped).getByRole('button', { name: 'Resume agent' })).toBeVisible();
    await expect(filled(canvasElement).map((button) => button.textContent)).toEqual([
      'Check outcome',
    ]);
  },
};
/**
 * An interrupted row says why its agent stopped under its facts line (#249), from the attempt's
 * structured stop only: a usage limit with when it resets, the owner's own Stop.
 */
export const StopCauses: Story = {
  tags: ['capture'],
  args: { scenario: 'stopCauses' },
  beforeEach: pinStoryClock,
  play: async ({ canvasElement }) => {
    const needsYou = await findGroup(canvasElement, 'Needs you');
    await expect(
      within(needsYou).getByText(/^\S.* reached its usage limit\. Limit resets /),
    ).toBeVisible();
    await expect(within(needsYou).getByText('Stopped by you.')).toBeVisible();
  },
};
/**
 * An agent that ended its answer without finishing the step waits for the owner's reply, given in
 * its Session; one the owner stopped still offers Resume agent.
 */
export const WaitsForAnswer: Story = {
  tags: ['capture'],
  args: { scenario: 'waitsForAnswer' },
};
/**
 * Switch agent… on the Specification NOW (owner round 4): the two rows Claude's usage limit stopped
 * lead with Switch agent…, and so does Claude's row the owner stopped, as the Runtime refuses every
 * start of Claude until the reset; Codex's row leads with Resume agent.
 */
export const StoppedSwitchAgent: Story = {
  tags: ['capture'],
  args: { scenario: 'stoppedSwitch' },
  beforeEach: pinStoryClock,
  play: async ({ canvasElement }) => {
    const needsYou = await findGroup(canvasElement, 'Needs you');
    await waitFor(
      () =>
        expect(within(needsYou).getAllByRole('button', { name: 'Switch agent…' })).toHaveLength(3),
      { timeout: 10000 },
    );
    await expect(within(needsYou).getByRole('button', { name: 'Resume agent' })).toBeVisible();
  },
};

/**
 * A refused resume on the Specification NOW (ADR 0036, C1 PR 2): the row whose provider did not
 * resume its conversation leads with Switch agent… (as the one at the usage limit), its Resume
 * agent stays available in the `⋯` with why; the one the owner stopped leads with Resume agent.
 */
export const StoppedResumeRefused: Story = {
  tags: ['capture'],
  args: { scenario: 'stoppedRefused' },
  beforeEach: pinStoryClock,
  play: async ({ canvasElement }) => {
    const needsYou = await findGroup(canvasElement, 'Needs you');
    await waitFor(
      () =>
        expect(within(needsYou).getAllByRole('button', { name: 'Switch agent…' })).toHaveLength(2),
      { timeout: 10000 },
    );
    await expect(
      within(needsYou).getByText('Antigravity refused to resume the conversation.'),
    ).toBeVisible();
    await expect(within(needsYou).getByRole('button', { name: 'Resume agent' })).toBeVisible();
  },
};

/**
 * The owner's own work stays In progress: the person mark in the active tone, "You're working on
 * it", Finish ‹step›…, never counted as needing you.
 */
export const OwnerWorking: Story = {
  tags: ['contract'],
  args: { scenario: 'owner' },
  play: async ({ canvasElement }) => {
    const inProgress = await findGroup(canvasElement, 'In progress');
    const owned = rowsOf(inProgress).filter((row) => row.dataset.nowRow === 'owner-working');
    await expect(owned).toHaveLength(2);
    for (const row of owned) {
      await expect(within(row).getByText('You’re working on it')).toHaveClass('text-status-info');
      await expect(
        within(row).getByRole('button', { name: 'Finish Implementation…' }),
      ).toBeVisible();
    }
  },
};
export const LongNames = capture('long');

/**
 * Long names on a phone (375 px): a row's content keeps 12rem, so its commands fall under it rather
 * than squeezing it; no title is cut with an ellipsis and no command overlaps the content.
 */
export const LongNamesPhone: Story = {
  args: { scenario: 'long' },
  play: async ({ canvasElement }) => {
    try {
      await settleViewport(375, 812);
      await findGroup(canvasElement, 'In progress');
      for (const row of canvasElement.querySelectorAll<HTMLElement>('li[data-now-row]')) {
        const content = row.firstElementChild!.getBoundingClientRect();
        // The name is never cut: every line of it is shown.
        const title = row.firstElementChild!.querySelector<HTMLElement>('.font-medium')!;
        await expect(title.scrollHeight).toBeLessThanOrEqual(title.clientHeight + 1);
        const commands = row.querySelector<HTMLElement>('[data-now-row-commands]');
        if (commands) {
          const box = commands.getBoundingClientRect();
          // Beside the content only with 12rem left for it and the commands' indent (the text's
          // left edge, 0.875rem mark and 0.75rem gap); otherwise under it.
          await expect(box.top >= content.bottom - 1 || content.width + 26 >= 12 * 16 - 1).toBe(
            true,
          );
        }
      }

      // The row's `⋯` belongs to the whole row (owner, 2026-12-11, variant B): it stays in the
      // row's top-right corner on the title line, and a button that falls below starts at the
      // text's left edge, under the facts line.
      const menuRows = [...canvasElement.querySelectorAll<HTMLElement>('li[data-now-row]')].filter(
        (row) => row.querySelector('[data-now-row-menu]') !== null,
      );
      await expect(menuRows.length).toBeGreaterThan(0);
      for (const row of menuRows) {
        const rowBox = row.getBoundingClientRect();
        const title = row.firstElementChild!.querySelector<HTMLElement>('.font-medium')!;
        const titleBox = title.getBoundingClientRect();
        const facts = title.nextElementSibling!.getBoundingClientRect();
        const menu = row.querySelector<HTMLElement>('[data-now-row-menu]')!.getBoundingClientRect();
        await expect(Math.abs(menu.right - rowBox.right)).toBeLessThanOrEqual(1);
        await expect(menu.top).toBeLessThan(titleBox.top + titleBox.height / 2);
        await expect(menu.left).toBeGreaterThanOrEqual(titleBox.right - 1);
        const button = row.querySelector<HTMLElement>('[data-now-row-commands] > button');
        if (button) {
          const buttonBox = button.getBoundingClientRect();
          await expect(buttonBox.top).toBeGreaterThanOrEqual(facts.bottom - 1);
          await expect(Math.abs(buttonBox.left - titleBox.left)).toBeLessThanOrEqual(1);
        }
      }
    } finally {
      await settleViewport();
    }
  },
};

/**
 * An ordinary day (owner visual review, 2026-12-11): an agent implements one Task, one result waits
 * for confirmation, Next offers a continuation (Ready for review) and a fresh Task; no blocker.
 */
export const OrdinaryDay = capture('ordinaryDay');
/** A calm day: one agent works and Next offers what can start; nothing needs you. */
export const OrdinaryDayCalm = capture('ordinaryDayCalm');
/**
 * The calm day while the working agent holds the checkout (owner, 2026-12-11): Next's Run with
 * agent stays visible but disabled, one shared reason above the rows.
 */
export const OrdinaryDayStartHeld: Story = {
  tags: ['capture', 'contract'],
  args: { scenario: 'ordinaryDayHeld' },
  play: async ({ canvasElement }) => {
    const next = await findGroup(canvasElement, 'Next');
    const starts = await within(next).findAllByRole('button', { name: 'Run with agent…' });
    await expect(starts.every((button) => (button as HTMLButtonElement).disabled)).toBe(true);
    await expect(
      within(next).getAllByText('Start available after the current execution finishes.'),
    ).toHaveLength(1);
  },
};
/** The ordinary day with twelve Tasks across five groups. */
export const ManyTasks = capture('manyTasks');
/** Seven open attempts: In progress shows four rows, then "Show N more". */
export const Overflow: Story = {
  tags: ['capture', 'contract'],
  args: { scenario: 'overflow' },
  play: async ({ canvasElement }) => {
    const inProgress = await findGroup(canvasElement, 'In progress');
    await expect(rowsOf(inProgress)).toHaveLength(4);
    await userEvent.click(within(inProgress).getByRole('button', { name: /^Show \d+ more/ }));
    await waitFor(() => expect(rowsOf(inProgress).length).toBeGreaterThan(4));
  },
};

/**
 * Nothing open: no empty group; Next and Last completed carry the NOW. A Task whose next step only
 * a person may do offers its start on the Task, never Run with agent.
 */
export const NoneActive: Story = {
  tags: ['capture', 'contract'],
  args: { scenario: 'none' },
  play: async ({ canvasElement }) => {
    const next = await findGroup(canvasElement, 'Next');
    await expect(within(canvasElement).queryByRole('group', { name: 'In progress' })).toBeNull();
    await expect(within(canvasElement).getByText('Last completed')).toBeVisible();
    const human = await waitFor(() => {
      const row = rowsOf(next).find((candidate) =>
        candidate.textContent?.includes('Security sign-off'),
      );
      if (!row) {
        throw new Error('the human-only Task is not in Next yet');
      }

      return row;
    }, wait);
    await expect(within(human).queryByRole('button', { name: 'Run with agent…' })).toBeNull();
    await expect(within(human).getByRole('button', { name: 'Start on the task…' })).toBeVisible();
  },
};
/** Continuations lead Next: one ready for review, one with changes requested and View feedback. */
export const Continuations: Story = {
  tags: ['capture', 'contract'],
  args: { scenario: 'continuations' },
  play: async ({ canvasElement }) => {
    const next = await findGroup(canvasElement, 'Next');
    await waitFor(() =>
      expect(rowsOf(next).map((row) => row.dataset.nowRow)).toEqual([
        'next:changes-requested',
        'next:continuation',
        'next:fresh',
      ]),
    );
    // A continuation names the step its result handed to.
    await expect(within(next).getByText('Ready for Review')).toBeVisible();
    await expect(within(next).getByRole('button', { name: 'View feedback' })).toBeVisible();
  },
};
/** A person's own result is the newest completed one: named as the hand-off names them. */
export const ManualLastCompleted = capture('manual');
/** The owner's Refresh failed: one notice, state-changing commands disabled, navigation live. */
export const Stale: Story = {
  tags: ['capture', 'contract'],
  args: { scenario: 'stale' },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await findGroup(canvasElement, 'Needs you');
    // Refresh lives in the header's menu, which renders in a portal.
    await userEvent.click(canvas.getByRole('button', { name: 'More actions' }));
    await userEvent.click(
      await within(document.body).findByRole('menuitem', { name: 'Refresh' }, wait),
    );
    await canvas.findByText(/^Shown as read /, undefined, wait);
    await expect(canvas.getByText(/Commands are off until the page is read again\./)).toBeVisible();
    const stop = await waitFor(() => {
      const button = canvas.getAllByRole('button', { name: 'Stop agent' })[0]!;
      if (!(button as HTMLButtonElement).disabled) {
        throw new Error('Stop agent is not disabled yet');
      }

      return button;
    }, wait);
    // The disabled command points at the notice that says why.
    await expect(stop).toHaveAccessibleDescription(/Commands are off/);
    await expect(filled(canvasElement)).toEqual([]);
  },
};
/** The folder of the worktree went away while the page was open: the notice says it, and what to do. */
export const WorktreeGone: Story = {
  tags: ['contract'],
  args: { scenario: 'worktreeGone' },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await findGroup(canvasElement, 'Needs you');
    await userEvent.click(canvas.getByRole('button', { name: 'More actions' }));
    await userEvent.click(
      await within(document.body).findByRole('menuitem', { name: 'Refresh' }, wait),
    );
    await expect(
      await canvas.findByText('The worktree folder is missing', undefined, wait),
    ).toBeVisible();
    await expect(
      canvas.getByText(/^It was deleted.* Older data is shown, and commands are off\.$/),
    ).toBeVisible();
  },
};
export const WorktreeGoneMobile: Story = {
  ...WorktreeGone,
  tags: ['contract'],
  globals: { viewport: { value: 'mobile1', isRotated: false } },
};
/**
 * No Tasks yet (accepted shot 17-no-tasks): the Specification at its breakdown, Run with agent its main action and
 * Start beside it, Last completed its solution; no work groups.
 */
export const NoTasks: Story = {
  tags: ['capture', 'contract'],
  args: { scenario: 'noTasks' },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await canvas.findByText('Last completed', undefined, wait);
    await waitFor(
      () =>
        expect(filled(canvasElement).map((button) => button.textContent)).toEqual([
          'Run with agent…',
        ]),
      wait,
    );
    await expect(canvasElement.querySelector('[data-now-group]')).toBeNull();
  },
};

/** The Sessions could not be read: the section says so in place; NOW and Tasks are unaffected. */
export const SessionsUnreadable = capture('sessionsUnreadable');
/** The viewer may not read the Tasks: the Task parts of NOW and the Tasks section say so. */
export const TasksForbidden = capture('tasksForbidden');
/** The Tasks could not be read now: said in place with Retry, never an empty NOW. */
export const TasksUnreadable = capture('tasksUnreadable');

/**
 * Run with agent from a Next row: the Task's projection is read on press, the dialog asks for a
 * model the role does not assign, and once sent the row says Creating session… (the start stays in
 * flight here).
 */
export const RunWithAgentFromNext: Story = {
  tags: ['contract'],
  args: { scenario: 'continuations' },
  play: async ({ canvasElement }) => {
    const next = await findGroup(canvasElement, 'Next');
    await waitFor(() => expect(rowsOf(next).length).toBeGreaterThan(0), wait);
    await userEvent.click(
      within(rowsOf(next)[0]!).getByRole('button', {
        name: /^(Run|Continue) with agent…$/,
      }),
    );
    const dialog = await within(document.body).findByRole('dialog', {}, wait);
    await userEvent.click(
      await within(dialog).findByRole('button', { name: /Choose a model/ }, wait),
    );
    await userEvent.click(
      await within(document.body).findByRole('menuitemradio', { name: /Sonnet 5.6/ }, wait),
    );
    await waitFor(() => expect(within(document.body).queryByRole('menu')).toBeNull(), wait);
    await expect(dialog).toBeVisible();
    const footer = within(dialog).getByRole('button', { name: 'Cancel' }).parentElement!;
    const run = within(footer).getByRole('button', { name: 'Run with agent' });
    await waitFor(() => expect(run).toBeEnabled(), wait);
    await userEvent.click(run);
    await within(next).findByText('Creating session…', undefined, wait);
  },
};

/** A command that no longer applies says so on its row (the Task moved on): never silently. */
export const RowCommandMovedOn: Story = {
  tags: ['contract'],
  args: { scenario: 'one' },
  play: async ({ canvasElement }) => {
    const inProgress = await findGroup(canvasElement, 'In progress');
    // The fixture's Task projection has no agent attempt to stop: the state moved on. Stop is one
    // of the row's less frequent operations, in its menu.
    await userEvent.click(within(inProgress).getByRole('button', { name: /^More for / }));
    await userEvent.click(
      await within(document.body).findByRole('menuitem', { name: 'Stop agent' }, wait),
    );
    await expect(await within(inProgress).findByRole('alert', undefined, wait)).toHaveTextContent(
      /This task moved on/,
    );
  },
};
/** The same groups in Polish (plural forms, long words). */
export const Polish: Story = { tags: ['capture'], args: { scenario: 'parallel', locale: 'pl' } };

/**
 * NOW's "Workflow" entry opens the Workflow inspector (spec §5.7): the Secondary on split layouts,
 * its own screen on Narrow, titled with the workflow's name. One stepper: the done steps by name,
 * the wait step the run is at with its Tasks and Return through today's dialog, Close to come.
 */
export const WorkflowInspector: Story = {
  tags: ['capture', 'contract'],
  args: { scenario: 'parallel' },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await findGroup(canvasElement, 'Needs you');
    const entry = canvasElement.querySelector<HTMLElement>('[data-now-workflow-entry]')!;
    await expect(entry).toHaveTextContent('Workflow');
    await userEvent.click(entry);
    const steps = await canvas.findByRole('list', { name: 'Steps' }, wait);
    const current = steps.querySelector<HTMLElement>('[aria-current="step"]')!;
    await expect(within(current).getByText('Waiting for tasks')).toBeVisible();
    // The same Task progress as NOW on the same screen, never a count of its own.
    await expect(within(current).getByText('1 of 6 tasks done')).toBeVisible();
    await expect(current).toHaveTextContent('Continues when all tasks are done or cancelled.');
    await expect(
      within(current).getByRole('button', { name: 'Return to Break the solution down…' }),
    ).toBeVisible();
    await expect(within(steps).getByText('Review the breakdown')).toBeVisible();
    await expect(canvas.getByRole('button', { name: 'Execution history' })).toBeVisible();
  },
};

/**
 * Reported dogfood case (#286): 0/12 done, two Tasks waiting for Start and two waiting for
 * owner review; zero agents running and no animated spinners.
 */
export const ReportedZeroDone: Story = {
  tags: ['contract'],
  args: { scenario: 'reportedZeroDone' },
  beforeEach: pinStoryClock,
  play: async ({ canvasElement }) => {
    const progress = await within(canvasElement).findByText('0 of 12 tasks done', undefined, wait);
    await expect(progress).toBeVisible();
    await expect(within(canvasElement).getByText('4 started · 2 ready')).toBeVisible();
    await expect(within(canvasElement).queryByText(/agent running/)).toBeNull();
    const needsYou = await findGroup(canvasElement, 'Needs you');
    await expect(rowsOf(needsYou).map((row) => row.dataset.nowRow)).toEqual([
      'awaiting-confirmation',
      'awaiting-confirmation',
    ]);
    const next = await findGroup(canvasElement, 'Next');
    await expect(rowsOf(next)).toHaveLength(2);
    await expect(canvasElement.querySelectorAll('.animate-spin')).toHaveLength(0);
  },
};

/** NOW loading state: reserves the typical NOW footprint while the projection is being read. */
export const NowLoading: Story = {
  tags: ['!autodocs'],
  args: { scenario: 'ordinaryDay', projectionPending: true },
};

/** NOW transitions from the loading skeleton to the real content without popping in from zero height. */
export const LoadingTransition: Story = {
  tags: ['contract'],
  args: { scenario: 'ordinaryDay', projectionDelayMs: 500 },
  beforeEach: pinStoryClock,
  play: async ({ canvasElement }) => {
    await waitFor(() => {
      const node = canvasElement.querySelector<HTMLElement>('[data-now-loading]');
      void expect(node).not.toBeNull();
      void expect(node!.getBoundingClientRect().height).toBeGreaterThanOrEqual(180);
    }, wait);

    await findGroup(canvasElement, 'Needs you');
    await expect(canvasElement.querySelector('[data-now-loading]')).toBeNull();
    await expect(within(canvasElement).getByText('Waiting for tasks')).toBeVisible();
  },
};
