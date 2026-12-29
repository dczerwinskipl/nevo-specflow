import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, userEvent, waitFor, within } from 'storybook/test';
import {
  WorkflowExecutionFixture,
  findNowBlock,
  gitDuringOperation,
} from '../ProjectWorkflowExecution.stories-support';
import type { ResultAnswer } from '@nevo/specflow-contracts/workflow';
import {
  confirmationAnswered,
  pinStoryClock,
  stoppedAttemptGit,
} from './agentAttempt.stories-support';
import { stillUnknownAnswer } from './checkTurnOutcome.test-support';
import type { SpecFlowServicesOptions } from '../../../../services';
import { settleViewport } from '../../../../test-support/viewportSettle.stories-support';

/*
 * The Now block while an agent runs a step and after it stops, once per state the Runtime can report
 * (`agentAttempt.stories-support`), on the routed Full Task page (the Specification Overview for the
 * result that waits for the owner). Only the Runtime ports are fakes. Each story checks the position
 * line, the note that explains the state and the actions: the main action and at most one secondary,
 * never three buttons in one row.
 */
const meta = {
  title: 'SpecFlow/Screens/Agent attempt',
  component: WorkflowExecutionFixture,
  excludeStories: ['WorkflowExecutionFixture'],
  parameters: { layout: 'fullscreen' },
  args: { scenario: 'attempt-working', locale: 'en' },
} satisfies Meta<typeof WorkflowExecutionFixture>;
export default meta;
type Story = StoryObj<typeof meta>;

const wait = { timeout: 10000 };

async function findNow(canvasElement: HTMLElement) {
  return findNowBlock(canvasElement);
}

/**
 * The labels of the buttons the owner has for the attempt, in order: the agent-work row's commands,
 * then the Now's action row (the `⋯` menus are not part of it).
 */
function actionsOf(now: HTMLElement) {
  return Array.from(
    now.querySelectorAll(
      '[data-now-executor] [data-now-row-commands] button, [data-slot="workflow-actions"] button',
    ),
  )
    .map((button) => button.textContent)
    .filter(Boolean);
}

/** The agent-work row's `⋯` operations, opened (Stop agent, as on the Specification's NOW). */
async function rowMenuOf(now: HTMLElement) {
  const trigger = now.querySelector<HTMLElement>(
    '[data-now-executor] [data-now-row-commands] button[aria-label]',
  );
  if (!trigger) {
    return [];
  }

  await userEvent.click(trigger);
  const items = await within(document.body).findAllByRole('menuitem', {}, wait);
  const labels = items.map((item) => item.textContent);
  await userEvent.keyboard('{Escape}');

  return labels;
}

/**
 * Running: the Specification NOW's agent-work row (owner, 2026-12-11): the spinner, "Agent
 * working", `Claude Code · 6 min`, Open session as the primary on the right and Stop agent in the
 * row's `⋯`; no second action row.
 */
export const Running: Story = {
  play: async ({ canvasElement }) => {
    const now = await findNow(canvasElement);
    const row = await waitFor(() => {
      const found = now.querySelector<HTMLElement>('[data-now-executor="working"]');
      if (!found) {
        throw new Error('the agent-work row is not there yet');
      }

      return found;
    }, wait);
    await expect(row.querySelector('[data-now-row-state="info"]')).toHaveTextContent(
      'Agent working',
    );
    // `tool · how long it runs` (this fixture's start is a fixed date, so its unit varies).
    await expect(row).toHaveTextContent(/Agent workingClaude( Code)? · \d+ \w+/);
    await expect(within(row).getByRole('button', { name: 'Open session' }).className).toContain(
      'bg-action-primary',
    );
    await expect(actionsOf(now)).toEqual(['Open session']);
    await expect(await rowMenuOf(now)).toEqual(['Stop agent']);
    // The compact Task NOW adds no working note: Stop beside the state says it all.
    await expect(within(now).queryByText(/You don't need to do anything/)).toBeNull();
  },
};

/** The Feedback view once it is open in the Secondary. */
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
 * The Task page: Now's View feedback opens the same Feedback view as the Overview, read from the
 * Task's own workflow history, at its reading width (never a sliver while the history loads).
 */
export const TaskFeedback: Story = {
  args: { scenario: 'attempt-working' },
  play: async ({ canvasElement }) => {
    const now = await findNow(canvasElement);
    await userEvent.click(await within(now).findByRole('button', { name: 'View result' }, wait));
    const view = await feedbackView();
    await expect(within(view).getByRole('heading', { name: 'Review' })).toBeVisible();
    await expect(view.querySelector('[data-feedback-markdown]')?.textContent).toBeTruthy();
    await expect(view.getBoundingClientRect().width).toBeGreaterThan(300);
  },
};

/** The result waiting for the owner: View feedback opens the attempt's Feedback view. */
export const ConfirmationFeedback: Story = {
  args: { scenario: 'attempt-confirmation' },
  play: async ({ canvasElement }) => {
    const now = await findNow(canvasElement);
    await userEvent.click(await within(now).findByRole('button', { name: 'View feedback' }, wait));
    const view = await feedbackView();
    await expect(within(view).getByText(/Five tasks cover the token exchange/)).toBeVisible();
  },
};

/** Stopping: the step stays locked until the process is proven ended; nothing says "stopped" yet. */
/**
 * The agent's Turn waits for the owner's answer to a question in its Session: the row says so and
 * the main action opens the Session, never "nothing to do" (dogfood #189).
 */
export const WaitingForOwner: Story = {
  args: { scenario: 'attempt-waiting-for-owner' },
  play: async ({ canvasElement }) => {
    const now = await findNow(canvasElement);
    await expect(await within(now).findByText(/Waiting for your answer/)).toBeVisible();
    await expect(within(now).queryByText(/You don't need to do anything/)).toBeNull();
    await expect(actionsOf(now)).toEqual(['Answer the question']);
    await expect(await rowMenuOf(now)).toEqual(['Stop agent']);
    // Nothing runs while the agent waits for the owner: no in-progress mark.
    await expect(now.querySelector('[data-now-active]')).toBeNull();
  },
};

/** Its Turn ended while it asks to change its Task: it waits, and nothing says that it stopped. */
export const TaskChange: Story = {
  args: { scenario: 'attempt-task-change' },
  play: async ({ canvasElement, args }) => {
    if (args.locale === 'pl') {
      return;
    }

    const now = await findNow(canvasElement);
    await expect(await within(now).findByText('asks to change its Task', {}, wait)).toBeVisible();
    await expect(within(now).getAllByText(/waiting for/i)).toHaveLength(1);
    await expect(actionsOf(now)).toEqual(['Open session']);
    await expect(within(now).queryByText(/stopped/i)).toBeNull();
    await expect(within(now).queryByRole('button', { name: 'Resume agent' })).toBeNull();
  },
};

export const Stopping: Story = {
  args: { scenario: 'attempt-stopping' },
  play: async ({ canvasElement }) => {
    const now = await findNow(canvasElement);
    await expect(await within(now).findByText(/stopping the agent/i, {}, wait)).toBeVisible();
    await expect(within(now).getByText(/stays locked until SpecFlow sees/)).toBeVisible();
    // As the Specification's row: the state, Open session; no second Stop.
    await expect(now.querySelector('[data-now-executor="stopping"]')).toHaveTextContent(
      /Stopping the agent/,
    );
    await expect(actionsOf(now)).toEqual(['Open session']);
    await expect(await rowMenuOf(now)).toEqual([]);
    await expect(within(now).queryByText(/stopped/)).toBeNull();
  },
};

/** A Return during the attempt waits for the agent to stop: nothing to click, and why. */
export const ReturnRequested: Story = {
  args: { scenario: 'attempt-return-requested' },
  play: async ({ canvasElement }) => {
    const now = await findNow(canvasElement);
    await expect(
      await within(now).findByText(/only once its process has ended/, {}, wait),
    ).toBeVisible();
    await expect(now.querySelector('[data-now-executor="stopping"]')).not.toBeNull();
    await expect(actionsOf(now)).toEqual(['Returning…', 'Open session']);
  },
};

/** The agent could not be stopped: the return keeps waiting and Stop again is the action. */
export const ReturnStopFailed: Story = {
  args: { scenario: 'attempt-return-stop-failed' },
  play: async ({ canvasElement }) => {
    const now = await findNow(canvasElement);
    await expect(await within(now).findByRole('alert', {}, wait)).toBeVisible();
    await expect(actionsOf(now)).toEqual(['Stop again', 'Open session']);
  },
};

/**
 * Take over: the dialog says the agent's files stay uncommitted and lists them as the checkout's
 * Git state names the attempt's work, with their count (the Repository block counts the same).
 */
export const TakeOver: Story = {
  args: { scenario: 'attempt-stopped', git: stoppedAttemptGit },
  play: async ({ canvasElement }) => {
    const now = await findNow(canvasElement);
    // Take over… is in the row's `⋯` (owner, 2026-12-15 round 4).
    await within(now).findByRole('button', { name: 'Resume agent' }, wait);
    await userEvent.click(
      now.querySelector<HTMLElement>(
        '[data-now-executor] [data-now-row-commands] button[aria-label]',
      )!,
    );
    await userEvent.click(
      await within(document.body).findByRole('menuitem', { name: 'Take over…' }, wait),
    );
    const dialog = await within(document.body).findByRole('dialog', {}, wait);
    await expect(within(dialog).getByText('Take over Implementation')).toBeVisible();
    await expect(
      await within(dialog).findByText('The agent’s work stays: 5 files', {}, wait),
    ).toBeVisible();
    await userEvent.click(within(dialog).getByRole('button', { name: 'View 5 files' }));
    await waitFor(() => expect(within(dialog).getByText('src/auth/refresh.ts')).toBeVisible());
    await expect(dialog).not.toHaveTextContent('.execution/');
    const footer = within(dialog).getByRole('button', { name: 'Cancel' }).parentElement!;
    await expect(
      within(footer)
        .getAllByRole('button')
        .map((button) => button.textContent),
    ).toEqual(['Cancel', 'Take over']);
  },
};

/** A rebase started in a terminal: it is named exactly where Resume agent stood. */
export const DuringGitOperation: Story = {
  args: { scenario: 'attempt-stopped', git: gitDuringOperation('rebase') },
  play: async ({ canvasElement }) => {
    const now = await findNow(canvasElement);
    await expect(await within(now).findByText(/^Rebase in progress/, {}, wait)).toBeVisible();
    await expect(actionsOf(now)).toEqual(['Open repository']);
    await expect(await rowMenuOf(now)).toContain('Open session');
  },
};

/** Outcome unknown: one line says what to do, and Check outcome is the main action. */
export const OutcomeUnknown: Story = {
  args: { scenario: 'attempt-unknown', git: stoppedAttemptGit },
  play: async ({ canvasElement }) => {
    const now = await findNow(canvasElement);
    await expect(
      await within(now).findByText('Check whether the agent has finished.', {}, wait),
    ).toBeVisible();
    await expect(within(now).queryByRole('alert')).toBeNull();
    await expect(actionsOf(now)).toEqual(['Check outcome', 'Open session']);
  },
};

/** A check of the outcome under way, then one that proved nothing. */
const checkedOn = (
  reconcile: NonNullable<SpecFlowServicesOptions['managedSessionsApi']>['reconcile'],
): Story => ({
  args: {
    ...OutcomeUnknown.args,
    overrideServices: (options) => ({
      ...options,
      managedSessionsApi: { ...options.managedSessionsApi!, reconcile },
    }),
  },
  play: async ({ canvasElement }) => {
    const now = await findNow(canvasElement);
    await userEvent.click(
      await within(now).findByRole('button', { name: /^(Check outcome|Sprawdź wynik)$/ }, wait),
    );
  },
});
/** The (i) beside the state, opened from the keyboard. */
export const OutcomeHint: Story = {
  args: OutcomeUnknown.args!,
  play: async ({ canvasElement }) => {
    const now = await findNow(canvasElement);
    (
      await within(now).findByRole(
        'button',
        { name: /^(About the agent’s status|O stanie agenta)$/ },
        wait,
      )
    ).focus();
    await userEvent.keyboard('{Enter}');
    await waitFor(() =>
      expect(
        within(document.body).getByText(/end the agent’s process|zakończ proces agenta/),
      ).toBeVisible(),
    );
  },
};
export const OutcomeChecking: Story = checkedOn(() => new Promise(() => undefined));
export const OutcomeStillUnknown: Story = checkedOn(() => Promise.reject(stillUnknownAnswer()));

/** An attempt of another clone: Take over says what it does not do. */
export const Unrecorded: Story = { args: { scenario: 'attempt-unrecorded' } };
export const UnrecordedTakeOver: Story = {
  ...Unrecorded,
  play: async ({ canvasElement }) => {
    const now = await findNow(canvasElement);
    await userEvent.click(
      await within(now).findByRole('button', { name: /^(Take over|Przejmij)…/ }, wait),
    );
    await within(document.body).findByRole('dialog', {}, wait);
  },
};

/**
 * Two actions on a phone (375 px): the state keeps 12rem, so Retry start and Take over fall under
 * it; the state reads on at most two lines, never one letter per line.
 */
export const SessionMissingPhone: Story = {
  args: { scenario: 'attempt-session-missing' },
  play: async ({ canvasElement }) => {
    try {
      await settleViewport(375, 812);
      const now = await findNow(canvasElement);
      const state = await within(now).findByText('Agent stopped', {}, wait);
      const lineHeight = parseFloat(getComputedStyle(state).lineHeight);
      await expect(state.getBoundingClientRect().height).toBeLessThanOrEqual(lineHeight * 2 + 1);
      // The agent-work row: its content keeps 12rem, its commands fall under it.
      const row = now.querySelector<HTMLElement>('[data-now-executor] li[data-now-row]')!;
      const content = row.firstElementChild!.getBoundingClientRect();
      const actions = row.querySelector('[data-now-row-commands]')!.getBoundingClientRect();
      await expect(content.width).toBeGreaterThanOrEqual(12 * 16 - 1);
      await expect(actions.top).toBeGreaterThanOrEqual(content.bottom - 1);
    } finally {
      await settleViewport();
    }
  },
};

/** The attempt started but its Session was never created: Continue reads Retry start. */
export const SessionMissing: Story = {
  args: { scenario: 'attempt-session-missing' },
  play: async ({ canvasElement }) => {
    const now = await findNow(canvasElement);
    // Interrupted, as the Specification's row says it; the note says the agent did not start.
    await expect(await within(now).findByText('Agent stopped', {}, wait)).toBeVisible();
    await expect(within(now).getByText(/did not start/i)).toBeVisible();
    await expect(actionsOf(now)).toEqual(['Retry start']);
  },
};

/** Ended without a result: what Continue does, and Continue as the main action. */
export const EndedWithoutResult: Story = {
  args: { scenario: 'attempt-stopped' },
  play: async ({ canvasElement }) => {
    const now = await findNow(canvasElement);
    await expect(await within(now).findByText('Agent stopped', {}, wait)).toBeVisible();
    await expect(now.querySelector('[data-now-executor]')).toHaveTextContent(/stopped .+ ago/);
    await expect(
      within(now).getByText('The agent stopped without proposing a result.'),
    ).toBeVisible();
    // One button; Switch agent…, Take over… and Open session are the row's `⋯`.
    await expect(actionsOf(now)).toEqual(['Resume agent']);
    await expect(await rowMenuOf(now)).toEqual(['Switch agent…', 'Take over…']);
    await expect(within(now).getByRole('button', { name: 'Resume agent' })).toBeEnabled();
  },
};

/**
 * The agent ended its answer without finishing the step: the row waits for the owner's reply, given
 * in the Session; resuming without one is in the `⋯`.
 */
export const WaitsForAnswer: Story = {
  args: { scenario: 'attempt-no-result', locale: 'pl' },
};

/** The same, but the agent has not got what the owner already wrote: Resume agent leads. */
export const MessageWaits: Story = {
  args: { scenario: 'attempt-message-waits', locale: 'pl' },
};

/**
 * Stopped by the provider's usage limit (#249): the note says why, from the Session's record of the
 * Turn, and when the limit resets; Resume agent stays as Continue's own check allows it.
 */
export const EndedAtProviderLimit: Story = {
  args: { scenario: 'attempt-stopped-limit' },
  beforeEach: pinStoryClock,
  play: async ({ canvasElement }) => {
    const now = await findNow(canvasElement);
    await expect(
      await within(now).findByText(/^\S.* reached its usage limit\.$/, {}, wait),
    ).toBeVisible();
    await expect(now).toHaveTextContent(/Limit resets .*\d{1,2}:\d{2}/);
    await expect(within(now).getByRole('button', { name: 'Resume agent' })).toBeEnabled();
  },
};

/** The agent's result was not accepted: one reason per line, in plain words. */
export const ProposalRefused: Story = {
  args: { scenario: 'attempt-refused' },
  play: async ({ canvasElement }) => {
    const now = await findNow(canvasElement);
    const alert = await within(now).findByRole('alert', {}, wait);
    await expect(
      within(alert).getByText(
        /The agent proposed Ready for review, and SpecFlow did not accept it/,
      ),
    ).toBeVisible();
    await expect(within(alert).getByText('specs/active/single-sign-on/notes.md')).toBeVisible();
    await expect(within(alert).getByText(/Give it a type or delete it/)).toBeVisible();
    await expect(within(now).getByRole('button', { name: 'Resume agent' })).toBeEnabled();
  },
};

/**
 * The agent proposed to suspend the step with unfinished work (#328): the row waits for the owner
 * with Confirm and suspend and Reject; the note says what both do, the reason and the files.
 */
export const SuspensionHeld: Story = {
  args: { scenario: 'attempt-suspension-held' },
  play: async ({ canvasElement }) => {
    const now = await findNow(canvasElement);
    await expect(
      await within(now).findByText(
        'The agent proposes to suspend this step: The Specification needs a change.',
        {},
        wait,
      ),
    ).toBeVisible();
    await expect(within(now).getByText(/token lifetime/)).toBeVisible();
    await expect(actionsOf(now)).toEqual(['Confirm and suspend', 'Reject']);
  },
};

/** The held suspension in Polish. */
export const SuspensionHeldPolish: Story = {
  args: { scenario: 'attempt-suspension-held', locale: 'pl' },
  play: async ({ canvasElement }) => {
    const now = await findNow(canvasElement);
    await expect(
      await within(now).findByRole('button', { name: 'Potwierdź i wstrzymaj' }, wait),
    ).toBeVisible();
  },
};

/** Reject of a held suspension: the reason, Reject and Reject and continue (main). */
export const SuspensionReject: Story = {
  args: { scenario: 'attempt-suspension-held' },
  play: async ({ canvasElement }) => {
    const now = await findNow(canvasElement);
    await userEvent.click(await within(now).findByRole('button', { name: 'Reject' }, wait));
    const dialog = await within(document.body).findByRole('dialog', {}, wait);
    await expect(within(dialog).getByText('Reject the suspension')).toBeVisible();
    await expect(
      within(dialog).getByRole('button', { name: 'Reject and continue' }),
    ).toBeDisabled();
    await userEvent.type(within(dialog).getByRole('textbox'), 'Keep the 15 minute lifetime.');
    await expect(within(dialog).getByRole('button', { name: 'Reject and continue' })).toBeEnabled();
  },
};

/** Files changed between the Turns: shown before the click, with Continue disabled. */
export const ContinueRefusedFilesChanged: Story = {
  args: { scenario: 'attempt-continue-refused' },
  play: async ({ canvasElement }) => {
    const now = await findNow(canvasElement);
    const alert = await within(now).findByRole('alert', {}, wait);
    await expect(
      within(alert).getByText('The agent cannot resume: 2 files changed since it stopped.'),
    ).toBeVisible();
    await expect(within(alert).getByText('src/auth/refresh.ts')).toBeVisible();
    await expect(within(alert).getByText(/never counts someone else’s edits/)).toBeVisible();
    // The resume was refused: Switch agent… leads, Check again is in the `⋯` (round 4).
    await expect(actionsOf(now)).toEqual(['Switch agent…']);
    await expect(await rowMenuOf(now)).toEqual(['Check again', 'Take over…']);
  },
};

/**
 * The provider refused to resume the conversation at the last Turn (ADR 0036, C1 PR 2): Switch
 * agent… leads; Resume agent stays available in the `⋯`, its second line says why.
 */
export const ResumeRefused: Story = {
  args: { scenario: 'attempt-resume-refused' },
  play: async ({ canvasElement }) => {
    const now = await findNow(canvasElement);
    await waitFor(() => expect(actionsOf(now)).toEqual(['Switch agent…']), wait);
    await expect(await rowMenuOf(now)).toEqual([
      'Resume agentProvider refused to resume',
      'Take over…',
    ]);
  },
};

/**
 * A refused resume whose interrupt cannot run (its facts are unreadable): Resume agent leads, as it
 * can; Switch agent… waits in the `⋯`, disabled with why.
 */
export const ResumeRefusedSwitchUnavailable: Story = {
  args: { scenario: 'attempt-resume-refused-no-switch' },
  play: async ({ canvasElement }) => {
    const now = await findNow(canvasElement);
    await waitFor(() => expect(actionsOf(now)).toEqual(['Resume agent']), wait);
  },
};

/** The Session the attempt ran in no longer exists: Continue is refused and says why. */
export const SessionGone: Story = {
  args: { scenario: 'attempt-session-gone' },
  play: async ({ canvasElement }) => {
    const now = await findNow(canvasElement);
    await expect(
      await within(now).findByText(/its session no longer exists/i, {}, wait),
    ).toBeVisible();
    await expect(actionsOf(now)).toEqual(['Switch agent…']);
  },
};

/** The agent's result waits for the owner: the proposal, what Confirm applies, Confirm and Reject. */
export const ConfirmationPending: Story = {
  args: { scenario: 'attempt-confirmation' },
  play: async ({ canvasElement }) => {
    const now = await findNow(canvasElement);
    await expect(
      await within(now).findByText('Ready for your confirmation', {}, wait),
    ).toBeVisible();
    await expect(within(now).getByText('Tasks approved')).toBeVisible();
    await expect(within(now).getByText(/^You will approve 5 tasks and move on to /)).toBeVisible();
    await expect(actionsOf(now)).toEqual(['Confirm', 'Reject']);
  },
};

/** The owner's answer while another agent works (ADR 0049): saved, then given back to decide again. */
const answeredWith = (answer: Partial<ResultAnswer>): Story['args'] => ({
  scenario: 'attempt-confirmation',
  overrideServices: (options) => ({
    ...options,
    taskAuthoringApi: {
      ...options.taskAuthoringApi!,
      specificationActions: () => Promise.resolve(confirmationAnswered(answer)),
    },
  }),
});

export const AnswerSaved: Story = {
  args: answeredWith({ waitsFor: 'agent-turn' }),
  play: async ({ canvasElement }) => {
    const now = await findNow(canvasElement);
    await expect(await within(now).findByText('Confirmation saved', {}, wait)).toBeVisible();
    await expect(
      within(now).getByText('It will be applied automatically when the other agent finishes.'),
    ).toBeVisible();
    await expect(actionsOf(now)).toEqual(['Withdraw']);
  },
};

/** What the owner wrote stays readable until it is applied: three lines, the rest on request. */
export const RejectionSaved: Story = {
  args: answeredWith({
    decision: 'reject',
    waitsFor: 'agent-turn',
    feedback: [
      'Split the audit log task: the record and the screen are two changes.',
      'Name who reads the log, and for how long an entry is kept.',
      '',
      'Leave out the export. It needs its own decision first, and nobody asked for it in this change.',
      'Then say in the summary what you left out.',
    ].join('\n'),
  }),
  play: async ({ canvasElement }) => {
    const now = await findNow(canvasElement);
    await expect(await within(now).findByText('Rejection saved', {}, wait)).toBeVisible();
    await userEvent.click(within(now).getByRole('button', { name: 'Show more' }));
    await expect(within(now).getByText(/what you left out/)).toBeVisible();
    // Collapsed again by keyboard: the control is the same one, so the focus stays on it.
    await expect(within(now).getByRole('button', { name: 'Show less' })).toHaveFocus();
    await userEvent.keyboard('{Enter}');
    await expect(within(now).getByRole('button', { name: 'Show more' })).toHaveFocus();
  },
};

export const AnswerToDecideAgain: Story = {
  args: answeredWith({
    state: 'needs-review',
    reason: { code: 'WORKFLOW_CONFIRMATION_CHANGED', message: 'Changed.' },
  }),
  play: async ({ canvasElement }) => {
    const now = await findNow(canvasElement);
    await expect(await within(now).findByText('Decide again', {}, wait)).toBeVisible();
    await expect(actionsOf(now)).toEqual(['Confirm', 'Reject']);
  },
};

/** Reject needs the owner's feedback before it can be sent. */
export const ConfirmationReject: Story = {
  args: { scenario: 'attempt-confirmation' },
  play: async ({ canvasElement }) => {
    const now = await findNow(canvasElement);
    await userEvent.click(await within(now).findByRole('button', { name: 'Reject' }, wait));
    const dialog = await within(document.body).findByRole('dialog', {}, wait);
    await expect(within(dialog).getByText('Reject the agent’s result')).toBeVisible();
    const reject = within(dialog).getByRole('button', { name: 'Reject' });
    await expect(reject).toBeDisabled();
    await userEvent.type(within(dialog).getByRole('textbox'), 'Split the audit log task.');
    await waitFor(() => expect(reject).toBeEnabled());
  },
};

/** While the Reject is sent the text is fixed and the dialog stays; the pressed button says so. */
export const ConfirmationRejectSending: Story = {
  ...ConfirmationReject,
  play: async (context) => {
    await ConfirmationReject.play?.(context);
    const dialog = within(within(document.body).getByRole('dialog'));
    await userEvent.click(dialog.getByRole('button', { name: 'Reject' }));
    const sending = await dialog.findByRole('button', { name: 'Rejecting…' });
    await expect(sending).toHaveFocus();
    await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeDisabled();
    const field = dialog.getByRole('textbox');
    await userEvent.type(field, ' And its screen.');
    await userEvent.keyboard('{Escape}');
    await expect(field).toHaveValue('Split the audit log task.');
    await expect(sending).toBeVisible();
  },
};

/*
 * The Task's history after the owner took Implementation over: the agent's attempt says how it
 * ended, lists what it kept (documents linked, files) and its Session; its events open on request.
 */
export const TakenOverWithHistory: Story = {
  args: { scenario: 'history-taken-over' },
  play: async ({ canvasElement }) => {
    await findNow(canvasElement);
    const [history] = await within(canvasElement).findAllByRole(
      'button',
      { name: /history/i },
      wait,
    );
    await userEvent.click(history!);
    const attempt = await waitFor(() => {
      const found = canvasElement.querySelector<HTMLElement>('[data-agent-attempt="taken-over"]');
      if (!found) {
        throw new Error('The agent attempt is not shown yet');
      }

      return within(found);
    }, wait);
    await expect(attempt.getByText(/^Taken over by /)).toBeVisible();
    await expect(attempt.getByText(/The agent stopped without a result ·/)).toBeVisible();
    // What it kept, collapsed: the documents by name, the other files by name and folder.
    await userEvent.click(attempt.getByRole('button', { name: '5 changed files' }));
    await expect(attempt.getByRole('button', { name: 'task.md tasks/t-04' })).toBeVisible();
    await expect(attempt.getByText('refresh.ts')).toBeVisible();
    await expect(attempt.getByText('Kept in the checkout, not committed')).toBeVisible();
    // What was achieved, not the lifecycle the Engine recorded.
    await expect(attempt.queryByText('The agent stopped')).toBeNull();
  },
};

/*
 * The step after an agent finished: the commit it made when it finished (read from the workflow
 * history), or why it failed and Retry commit inside the note.
 */
export const FinishedCommitted: Story = {
  args: { scenario: 'finished-committed' },
  play: async ({ canvasElement }) => {
    const now = await findNow(canvasElement);
    // One line of the Last hand-off: what was committed and the commit's short id.
    await expect(await within(now).findByText('Work committed · 3f9a1c7', {}, wait)).toBeVisible();
  },
};

/*
 * Another subject's agent holds this checkout (ADR 0028). Its outcome unknown: the Overview says in one
 * line where to check it, and offers no action of its own.
 */
export const HoldOutcomeUnknownOnOtherSubject: Story = {
  args: { scenario: 'hold-outcome-unknown' },
  play: async ({ canvasElement }) => {
    const now = await findNow(canvasElement);
    const note = (
      await within(now).findByText(/First check whether the agent has finished/, {}, wait)
    ).closest<HTMLElement>('[data-checkout-hold]')!;
    await expect(
      within(note).getByRole('link', { name: 'Rate-limit session refresh' }),
    ).toBeVisible();
    await expect(actionsOf(now)).toEqual([]);
  },
};

/** While the agent merely works, a lighter note where this block has an action that would wait. */
export const HoldWorkingOnOtherSubject: Story = {
  args: { scenario: 'hold-working' },
  play: async ({ canvasElement }) => {
    const now = await findNow(canvasElement);
    await expect(
      await within(now).findByText(/Another agent is working in this checkout/, {}, wait),
    ).toBeVisible();
    await expect(within(now).queryByRole('alert')).toBeNull();
    await expect(within(now).getByRole('button', { name: 'Finish step' })).toBeEnabled();
  },
};

/*
 * The commit of the finished attempt failed, or is still being made: one notice on the block says
 * nothing of the workflow can change until it is committed, with Start and Run with agent disabled;
 * Retry commit inside it (a pending commit offers it once it stalls).
 */
export const FinishedCommitFailed: Story = {
  args: { scenario: 'finished-commit-failed' },
  play: async ({ canvasElement }) => {
    const now = await findNow(canvasElement);
    const alert = await within(now).findByRole('alert', {}, wait);
    await expect(within(alert).getByText(/The workflow waits for this commit/)).toBeVisible();
    await expect(within(now).getByText('Step blocked')).toBeVisible();
    await expect(within(now).queryByText('Agent unavailable')).toBeNull();
    await userEvent.click(within(alert).getByRole('button', { name: /files wait for the commit/ }));
    await expect(await within(alert).findByText('COMMIT_BLOCKED')).toBeVisible();
    await expect(within(alert).getByRole('button', { name: 'Retry commit' })).toBeVisible();
    await expect(within(now).getByRole('button', { name: 'Run with agent…' })).toBeDisabled();
  },
};

/** The files are no longer what the agent left: the owner commits them, in the Repository screen. */
export const FinishedCommitFilesChanged: Story = {
  args: { scenario: 'finished-commit-failed', work: { finishedCode: 'MANUAL_COMMIT_CONFLICT' } },
  play: async ({ canvasElement }) => {
    const now = await findNow(canvasElement);
    const alert = await within(now).findByRole('alert', {}, wait);
    await expect(within(alert).getByText(/their version in the repository changed/)).toBeVisible();
    await expect(within(alert).getByRole('button', { name: 'Open repository' })).toBeVisible();
  },
};

export const FinishedCommitPending: Story = {
  args: { scenario: 'finished-commit-pending' },
  play: async ({ canvasElement }) => {
    const now = await findNow(canvasElement);
    await expect(
      await within(now).findByText(/SpecFlow is committing the work of Implementation/, {}, wait),
    ).toBeVisible();
    await expect(within(now).getByRole('button', { name: 'Run with agent…' })).toBeDisabled();
    // Also after a merge the commit waited for: Retry commit is offered once it stays pending longer.
    await expect(within(now).queryByRole('button', { name: 'Retry commit' })).toBeNull();
  },
};

/** The same during a merge: the commit is made once the merge ended, so nothing is offered here. */
export const FinishedCommitWaits: Story = {
  args: { scenario: 'finished-commit-pending', git: gitDuringOperation('merge') },
  play: async ({ canvasElement }) => {
    const now = await findNow(canvasElement);
    await expect(
      await within(now).findByText(/waits for the Git operation to end/, {}, wait),
    ).toBeVisible();
    await expect(
      within(now).queryByText(/SpecFlow is committing the work of Implementation/),
    ).toBeNull();
  },
};

/*
 * The agent's result waiting for the owner, with the commit of its work (made when it finished):
 * committed (its short id and files), still running (Confirm and Reject wait, the block keeps
 * reading, and Retry commit is offered once it stays pending), or failed (why, and Retry commit
 * inside the note; Confirm and Reject wait).
 */
export const ConfirmationCommitted: Story = {
  args: { scenario: 'attempt-confirmation', confirmationCommit: 'committed' },
  play: async ({ canvasElement }) => {
    const now = await findNow(canvasElement);
    // The agent's result names what its commit holds and the commit's short id, on one line.
    await expect(await within(now).findByText('Work committed · 3f9c2a1', {}, wait)).toBeVisible();
    await expect(within(now).getByRole('button', { name: 'Confirm' })).toBeEnabled();
  },
};

export const ConfirmationCommitPending: Story = {
  args: { scenario: 'attempt-confirmation', confirmationCommit: 'pending' },
  play: async ({ canvasElement }) => {
    const now = await findNow(canvasElement);
    await expect(
      await within(now).findByText(/SpecFlow is committing the work of/, {}, wait),
    ).toBeVisible();
    await expect(within(now).getByRole('button', { name: 'Confirm' })).toBeDisabled();
    await expect(within(now).getByRole('button', { name: 'Reject' })).toBeDisabled();
    await expect(actionsOf(now)).toEqual(['Confirm', 'Reject']);
    await expect(within(now).queryByRole('button', { name: 'Retry commit' })).toBeNull();
  },
};

export const ConfirmationCommitFailed: Story = {
  args: { scenario: 'attempt-confirmation', confirmationCommit: 'failed' },
  play: async ({ canvasElement }) => {
    const now = await findNow(canvasElement);
    const alert = await within(now).findByRole('alert', {}, wait);
    await expect(within(alert).getByText(/the branch is protected/)).toBeVisible();
    await expect(within(alert).getByText(/Confirm and Reject wait for this commit/)).toBeVisible();
    await expect(within(alert).getByRole('button', { name: 'Retry commit' })).toBeVisible();
    await expect(within(now).getByRole('button', { name: 'Confirm' })).toBeDisabled();
    await expect(within(now).getByRole('button', { name: 'Reject' })).toBeDisabled();
  },
};

/** Opens the Specification's Activity history and returns it once its workflow entries are read. */
async function openSpecificationHistory(canvasElement: HTMLElement) {
  const canvas = within(canvasElement);
  const history = () => canvas.queryByRole('complementary', { name: 'Activity history' });
  // Beside Overview on a wide screen the history is open already; a narrow one opens its screen.
  await canvas.findByRole('region', { name: 'Now' }, wait);
  if (!history()) {
    const opened = await canvas
      .findByRole('complementary', { name: 'Activity history' }, { timeout: 3000 })
      .catch(() => undefined);
    const direct = canvas.queryByRole('button', { name: 'Activity history' });
    if (opened) {
      // Open beside Overview already.
    } else if (direct) {
      await userEvent.click(direct);
    } else {
      // On a phone the history is one of the header's More actions.
      await userEvent.click(canvas.getAllByRole('button', { name: 'More actions' })[0]!);
      await userEvent.click(
        await within(document.body).findByRole('menuitem', { name: 'Activity history' }),
      );
    }
  }

  const aside = await canvas.findByRole('complementary', { name: 'Activity history' }, wait);
  await waitFor(() => expect(aside.querySelector('[data-attempt-entry]')).not.toBeNull(), wait);

  return within(aside);
}

/** The Activity history beside Overview or on its stacked screen. */
function historyOf(canvasElement: HTMLElement): HTMLElement {
  return within(canvasElement).getByRole('complementary', { name: 'Activity history' });
}

/** Each timeline entry by its title, with its outcome line when it has one, in order. */
function timelineOf(aside: HTMLElement): string[] {
  return Array.from(aside.querySelectorAll<HTMLElement>('li'))
    .filter((entry) => !entry.parentElement?.closest('li'))
    .map((entry) => {
      const heading = entry.querySelector('[role="heading"]');
      const outcome = entry.querySelector('[data-attempt-outcome]')?.textContent;
      const title = heading?.textContent ?? entry.textContent ?? '';

      return outcome ? `${title} · ${outcome}` : title;
    });
}

/**
 * Neither the agent's name nor Open session wraps: one line each. The name is "Claude Code · Opus
 * 5.5" where it fits, else the model alone beside the mark; never cut, always whole for assistive
 * technology.
 */
async function expectActorLinesOnOneLine(aside: HTMLElement, model_ = 'Opus 5.5') {
  for (const line of Array.from(aside.querySelectorAll<HTMLElement>('[data-attempt-actor]'))) {
    const name = line.querySelector<HTMLElement>('[data-agent-name]')!;
    await expect(name).toHaveAccessibleName(`Claude Code · ${model_}`);
    const model = name.querySelector<HTMLElement>('[data-agent-model]')!;
    await expect(model.textContent).toBe(model_);
    await expect(model.scrollWidth).toBeLessThanOrEqual(model.clientWidth);
    await expect(model.getBoundingClientRect().top).toBeLessThan(
      name.getBoundingClientRect().top + 2,
    );
    await expect(line.getBoundingClientRect().height).toBeLessThan(32);
  }
}

/*
 * The Specification's Activity history: one chronological timeline grouped by day, its agent's
 * attempts marked by how they ended, the owner's own attempt (handed back to the agent), a chat
 * Session outside the workflow with its "Session started", and "Specification created". The
 * Session an attempt already represents has no "Session started" of its own.
 */
export const SpecificationActivityHistory: Story = {
  args: { scenario: 'history-specification' },
  play: async ({ canvasElement }) => {
    const history = await openSpecificationHistory(canvasElement);
    await expect(history.getByText('Today')).toBeVisible();
    await expect(history.getByText('Yesterday')).toBeVisible();
    for (const outcome of [
      'Not confirmed yet',
      'Changes requested',
      'Completed',
      /^Taken over by /,
      'Handed to the agent',
      'Finished, but not committed',
      'Returned to Requirements',
    ]) {
      await expect(history.getByText(outcome)).toBeVisible();
    }

    await expect(history.getByText('Questions about the install matrix')).toBeVisible();
    await expect(history.getAllByText('Session started')).toHaveLength(1);
    await expect(history.getByText('Specification created')).toBeVisible();
    // No "Agent attempts" section of its own: one list.
    await expect(history.queryByText('Agent attempts')).toBeNull();

    // The change rows are collapsed; SpecFlow's own records are never one of them.
    await expect(history.getByRole('button', { name: '12 tasks' })).toHaveAttribute(
      'aria-expanded',
      'false',
    );
    await expect(history.queryByText('specification.yaml')).toBeNull();
    await expect(history.getAllByText('05f9d80')[0]).toBeVisible();
    await expect(history.getAllByRole('link', { name: 'Open session' })[0]).toBeVisible();
    await expect(history.getByText(/^Result not accepted/)).toBeVisible();
    // The elapsed range only, never a duration.
    await expect(history.queryByText(/ min ·|\d h \d+ min/)).toBeNull();
  },
};

/** The same history with the Completed Breakdown's change rows and the first feedback open. */
export const SpecificationActivityHistoryExpanded: Story = {
  args: { scenario: 'history-specification' },
  play: async ({ canvasElement }) => {
    const history = await openSpecificationHistory(canvasElement);
    await userEvent.click(history.getByRole('button', { name: '12 tasks' }));
    await expect(
      history.getByRole('link', { name: 'End-to-end acceptance and roadmap coverage' }),
    ).toBeVisible();
    await expect(history.getByRole('button', { name: '8 more tasks' })).toBeVisible();
    await userEvent.click(history.getByRole('button', { name: '8 changed files' }));
    // A file by its name and folder, never the repeated Specification prefix.
    await expect(history.getByText('install-matrix.md')).toBeVisible();
    await expect(history.getByText('notes')).toBeVisible();
    await userEvent.click(history.getAllByRole('button', { name: '3 changed files' })[0]!);
    await expect(history.getAllByText('overview.md')[0]).toBeVisible();
    // View feedback opens the one Feedback view; the timeline never expands it in place.
    await userEvent.click(history.getAllByRole('button', { name: 'View feedback' })[0]!);
    const feedback = await waitFor(() => {
      const view = document.body.querySelector<HTMLElement>('[data-feedback-view]');
      if (!view) {
        throw new Error('the Feedback view is not open yet');
      }

      return view;
    }, wait);
    await expect(within(feedback).getByText(/Install and init stay separate Tasks/)).toBeVisible();
  },
};

/**
 * nevo-2's history as the dogfood Runtime records it: seven agent attempts, the owner's Finish after
 * the take over and their Confirm of the second review (a line of that review's entry), newest first in one list ending with
 * "Specification created"; no "Session started" rows (every Session is an attempt's). Every
 * committed attempt names what it changed; the agent reads "Claude Code · Opus 5.5" on one line (the model alone beside the mark where it does not fit), at
 * 375 px and beside Overview.
 */
export const Nevo2ActivityHistory: Story = {
  args: { scenario: 'history-nevo-2' },
  play: async ({ canvasElement }) => {
    for (const [width, height] of [
      [1440, 900],
      [375, 812],
    ] as const) {
      await settleViewport(width, height);
      const history = await openSpecificationHistory(canvasElement);
      await expect(timelineOf(historyOf(canvasElement))).toEqual([
        'Review the breakdown · Breakdown approved',
        'Break the solution down · Breakdown proposed',
        'Review the breakdown · Changes requested',
        'Break the solution down · Breakdown proposed',
        'Design the solution · Solution designed',
        expect.stringMatching(/^Design the solution · Taken over by /),
        'Write the Specification · Specification written',
        'Gather requirements · Requirements agreed',
        'Specification created',
      ]);
      await expect(history.queryByText('Session started')).toBeNull();
      // The owner's Confirm is a line of the review it decided, not an entry of its own.
      await expect(history.getByText(/^Confirmed by dominikczerwinski · /)).toBeVisible();
      await expect(history.getAllByRole('button', { name: /changed files?$/ })).toHaveLength(5);
      // The effort chosen for the Sessions is named with the model (dogfood 4b).
      await expectActorLinesOnOneLine(historyOf(canvasElement), 'Opus 5.5 · high');
    }
  },
};

/**
 * The same after the alias `opus` moved to another version: the attempt configured with it names the
 * version Claude reported it ran as.
 */
export const ModelUsedHistory: Story = {
  args: { scenario: 'history-model-used' },
  play: async ({ canvasElement }) => {
    const history = await openSpecificationHistory(canvasElement);
    await expect(history.getAllByText('Model used: claude-opus-5-5')).toHaveLength(1);
  },
};

/**
 * Continue with a note (owner, PR 169): the same Continue opens a small dialog with an optional note
 * for the agent; Continue keeps the focus, so without a note it is one more press. Checked at 375 px
 * and on desktop: the dialog fits, the label names the note, and the submit says it sends the note.
 */
export const ContinueWithNote: Story = {
  args: { scenario: 'attempt-stopped' },
  play: async ({ canvasElement }) => {
    for (const [width, height] of [
      [375, 812],
      [1440, 900],
    ] as const) {
      await settleViewport(width, height);
      const now = await findNow(canvasElement);
      await userEvent.click(within(now).getByRole('button', { name: 'Resume agent' }));
      const dialog = await within(document.body).findByRole('dialog', {}, wait);
      const submit = within(dialog).getByRole('button', { name: 'Resume agent' });
      await waitFor(() => expect(submit).toHaveFocus());
      const field = within(dialog).getByLabelText('Note for the agent (optional)');
      await userEvent.type(field, 'Run the tests one file at a time.');
      await expect(
        within(dialog).getByRole('button', { name: 'Continue with the note' }),
      ).toBeEnabled();
      const bounds = dialog.getBoundingClientRect();
      await expect(bounds.left).toBeGreaterThanOrEqual(0);
      await expect(bounds.right).toBeLessThanOrEqual(width);
      await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
      await waitFor(() => expect(within(document.body).queryByRole('dialog')).toBeNull());
    }
  },
};
