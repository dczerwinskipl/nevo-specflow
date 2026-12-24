import { useMemo } from 'react';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, userEvent, waitFor, within } from 'storybook/test';
import type { FindingSignal, WorkflowActionProjection } from '@nevo/specflow-contracts/workflow';
import type { SpecFlowServicesOptions } from '../../../../services';
import { agentAttemptProjection } from '../agent/agentAttempt.stories-support';
import {
  WorkflowExecutionFixture,
  type WorkflowStoryScenario,
} from '../ProjectWorkflowExecution.stories-support';
import { taskWorkflowProjection } from '../projections.stories-support';
import {
  disputed,
  disputedThenNotFixed,
  elsewhereHolds,
  endedWithFindings,
  findingList,
  findingsHistory,
  findingsWithBlocks,
  heldWithFindings,
  longFinding,
  manyFindings,
  notFixed,
  onlyPendingFindings,
  repeatingSignals,
  reportedFixed,
  reviewWithFindings,
  reviewWithoutF5,
  runFindings,
  suspensionChanges,
  unanswered,
} from './findings.stories-support';
import { openFindings, wait } from './openFindings.stories-support';
import { RoutedSpecificationApp } from '../../overview/ControlCenterApp.stories-support';
import {
  controlCenterHistory,
  controlCenterProjection,
  controlCenterTaskList,
  controlCenterWorkspace,
} from '../../overview/controlCenter.stories-support';

/*
 * The review findings of a run (workflow-execution.md, "Review findings") in the routed application:
 * Now's row, the screen it opens, the owner's two decisions and the Finish dialog of a result that
 * waits for findings. Only the Runtime ports are fakes.
 */

type Variant =
  | 'agent-working'
  | 'agent-stopped'
  | 'your-review'
  | 'not-started'
  | 'confirmation'
  | 'ended'
  | 'long'
  | 'disputed-then-not-fixed'
  | 'closed-only'
  | 'ended-closed'
  | 'pending-only'
  | 'suspension'
  | 'commit-failed'
  | 'stash-failed'
  | 'finish-unread'
  | 'other-agent'
  | 'closed-failed'
  | 'many-working'
  | 'many-yours'
  | 'repeats'
  | 'many-finish';

function projectionOf(variant: Variant): WorkflowActionProjection {
  switch (variant) {
    case 'agent-stopped':
      return { ...agentAttemptProjection('stopped'), findings: runFindings() };
    case 'your-review':
      return reviewWithFindings();
    case 'long':
      return reviewWithFindings(runFindings([longFinding, reportedFixed, ...findingsWithBlocks]));
    case 'disputed-then-not-fixed':
      return reviewWithFindings(
        runFindings([disputedThenNotFixed, notFixed, disputed, reportedFixed]),
      );
    case 'not-started':
      return { ...taskWorkflowProjection('ready-agent'), findings: runFindings() };
    case 'confirmation':
      return {
        ...agentAttemptProjection('confirmation'),
        findings: runFindings(undefined, {
          pending: [
            { id: 'F2', change: 'verified', text: 'A retried request keeps the return URL.' },
            {
              id: 'F9',
              change: 'raised',
              place: 'requirements.md#logout',
              severity: 'blocking',
              text: 'Nothing says what happens to the other sessions after a logout.',
            },
          ],
        }),
      };
    case 'ended':
      return endedWithFindings(runFindings([disputed, unanswered]));
    case 'pending-only':
      return { ...agentAttemptProjection('confirmation'), findings: onlyPendingFindings };
    case 'suspension':
      return heldWithFindings(suspensionChanges, runFindings());
    case 'commit-failed':
      return {
        ...taskWorkflowProjection('ready-agent'),
        ...elsewhereHolds.commitFailed,
        findings: runFindings(),
      };
    case 'stash-failed':
      return {
        ...taskWorkflowProjection('ready-agent'),
        ...elsewhereHolds.stashFailed,
        findings: runFindings(),
      };
    case 'finish-unread':
      return reviewWithoutF5();
    case 'other-agent':
      return { ...reviewWithFindings(), ...elsewhereHolds.otherAgent };
    case 'many-working':
      return { ...agentAttemptProjection('working'), findings: runFindings(manyFindings(15, 5)) };
    case 'repeats':
      return {
        ...agentAttemptProjection('working'),
        findings: runFindings(manyFindings(15, 5), { signals: [...repeatingSignals] }),
      };
    case 'many-yours':
      return reviewWithFindings(runFindings(manyFindings(15, 5)));
    case 'many-finish':
      return reviewWithFindings(runFindings(manyFindings(12, 12)));
    case 'ended-closed':
      return endedWithFindings(runFindings([]));
    case 'closed-only':
      return reviewWithFindings(runFindings([]));
    default:
      return { ...agentAttemptProjection('working'), findings: runFindings() };
  }
}

/** The specification's own run in the two cases of a result that waits for confirmation. */
const onSpecification = (variant: Variant) =>
  variant === 'confirmation' || variant === 'pending-only';

function FindingsFixture({
  variant,
  locale = 'en',
}: {
  readonly variant: Variant;
  readonly locale?: 'en' | 'pl';
}) {
  const override = useMemo(() => {
    // The owner accepts the risk of F2: it is closed from then on, its commit failed.
    let decided = false;
    const read = () => {
      const projection = projectionOf(variant);

      return Promise.resolve(
        decided
          ? { ...projection, findings: runFindings([disputed, unanswered], afterDecision) }
          : projection,
      );
    };

    return (options: SpecFlowServicesOptions): SpecFlowServicesOptions => ({
      ...options,
      taskAuthoringApi: {
        ...options.taskAuthoringApi!,
        taskActions: read,
        ...(onSpecification(variant) ? { specificationActions: read } : {}),
      },
      workflowExecutionApi: {
        ...options.workflowExecutionApi!,
        history: () => Promise.resolve(findingsHistory()),
        findings: () =>
          variant === 'closed-failed'
            ? Promise.reject(new Error('not read'))
            : Promise.resolve(findingList()),
        decideFinding: () => {
          decided = true;

          return Promise.resolve({
            subject: { kind: 'task', specId: 'sso', taskId: 't-04' },
            finding: { ...notFixed, state: 'risk-accepted' },
            postActions: [
              {
                action: 'commit-execution-state',
                status: 'failed',
                code: 'GIT_COMMIT_FAILED',
                message: 'display only',
              },
            ],
          });
        },
      },
    });
  }, [variant]);
  const scenario: WorkflowStoryScenario = onSpecification(variant)
    ? 'attempt-confirmation'
    : [
          'your-review',
          'long',
          'disputed-then-not-fixed',
          'closed-only',
          'many-yours',
          'many-finish',
          'finish-unread',
        ].includes(variant)
      ? 'review'
      : 'attempt-working';

  return (
    <WorkflowExecutionFixture scenario={scenario} locale={locale} overrideServices={override} />
  );
}

const afterDecision = { closed: { verified: 1, rejected: 1, 'risk-accepted': 2 } };

const meta = {
  title: 'SpecFlow/Screens/Review findings',
  component: FindingsFixture,
  parameters: { layout: 'fullscreen' },
  args: { variant: 'agent-working' },
} satisfies Meta<typeof FindingsFixture>;
export default meta;
type Story = StoryObj<typeof meta>;
const PL_OPEN: Story['play'] = async ({ canvasElement }) => {
  await openFindings(canvasElement, 'Pokaż uwagi z review');
};

/** An agent works on them, and the menu says why a decision has to wait. */
export const Default: Story = {
  play: async ({ canvasElement }) => {
    const view = await openFindings(canvasElement);
    await expect(within(view).getByText('Agent is working on Implementation.')).toBeVisible();
    await userEvent.click(within(view).getByRole('button', { name: 'Actions for F2' }));
    const menu = await within(document.body).findByRole('menu');
    await waitFor(() =>
      expect(within(menu).getByText(/once the agent stops working/)).toBeVisible(),
    );
    await userEvent.keyboard('{Escape}');
  },
};

/** The closed ones, read when the screen opens: what became of each and who said so. */
export const Closed: Story = {
  tags: ['visual'],
  play: async ({ canvasElement }) => {
    const view = await openFindings(canvasElement);
    await userEvent.click(within(view).getByRole('button', { name: /Closed/ }));
    await expect(await within(view).findByText('F4 · Review · screens.md')).toBeInTheDocument();
    await expect(
      within(view).getByText('F1 · Review · src/session/refresh.ts:48'),
    ).toBeInTheDocument();
  },
};

/** The details of closed ones: the reason, who closed them and the attempts, for a verified one too. */
export const ClosedDetails: Story = {
  tags: ['visual'],
  play: async ({ canvasElement }) => {
    const view = await openFindings(canvasElement);
    await userEvent.click(within(view).getByRole('button', { name: /Closed/ }));
    for (const id of ['F1', 'F3', 'F4']) {
      await userEvent.click(await within(view).findByRole('button', { name: `Details of ${id}` }));
    }

    await expect(within(view).getByText('Checked with a changed state.')).toBeInTheDocument();
  },
};

/** From the keyboard: Enter opens the details and Space hides them, the focus stays. */
export const DetailsByKeyboard: Story = {
  tags: ['contract'],
  play: async ({ canvasElement }) => {
    const view = await openFindings(canvasElement);
    const toggle = within(view).getByRole('button', { name: 'Details of F2' });
    toggle.focus();
    await userEvent.keyboard('{Enter}');
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await expect(toggle).toHaveFocus();
    await expect(within(view).getByText(/a retried one still loses it/)).toBeInTheDocument();
    await userEvent.keyboard(' ');
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  },
};

/** The way to the step, from both presentations: Now's heading takes the focus. */
export const WayToTheStep: Story = {
  tags: ['contract'],
  args: { variant: 'your-review' },
  play: async ({ canvasElement }) => {
    const view = await openFindings(canvasElement);
    await userEvent.click(within(view).getByRole('button', { name: 'Go to the step' }));
    await waitFor(
      () => expect(document.getElementById('task-workflow-heading')).toHaveFocus(),
      wait,
    );
  },
};

/** The same from a finding's menu, which gives its own button the focus back first. */
export const WayFromTheMenu: Story = {
  tags: ['contract'],
  play: async ({ canvasElement }) => {
    const view = await openFindings(canvasElement);
    await userEvent.click(within(view).getByRole('button', { name: 'Actions for F2' }));
    await userEvent.click(
      await within(document.body).findByRole('menuitem', { name: 'Go to the step' }),
    );
    await waitFor(
      () => expect(document.getElementById('task-workflow-heading')).toHaveFocus(),
      wait,
    );
  },
};

/** The same where the findings cover the screen: they close first. */
export const WayToTheStepNarrow: Story = {
  ...WayToTheStep,
  globals: { viewport: { value: 'mobile1', isRotated: false } },
};

/** The way to the failed commit where the findings cover the screen: its retry takes the focus. */
export const WayToTheCommitNarrow: Story = {
  tags: ['contract'],
  args: { variant: 'commit-failed' },
  globals: { viewport: { value: 'mobile1', isRotated: false } },
  play: async ({ canvasElement }) => {
    const view = await openFindings(canvasElement);
    await userEvent.click(within(view).getByRole('button', { name: 'Go to the commit' }));
    await waitFor(
      () =>
        expect(within(document.body).getByRole('button', { name: 'Retry commit' })).toHaveFocus(),
      wait,
    );
  },
};

/** Fifteen open findings while the agent works on them: whose turn it is and how many block. */
export const Fifteen: Story = {
  tags: ['visual'],
  args: { variant: 'many-working' },
  play: async ({ canvasElement }) => {
    const view = await openFindings(canvasElement);
    await expect(within(view).getByText('Agent is working on Implementation.')).toBeInTheDocument();
    await expect(view.querySelectorAll('[data-finding]')).toHaveLength(5);
  },
};
export const PolishFifteen: Story = {
  tags: ['visual'],
  args: { variant: 'many-working', locale: 'pl' },
  play: PL_OPEN,
};

/** The same fifteen while the owner reviews: the introduction leads to the step. */
export const FifteenYours: Story = {
  tags: ['visual'],
  args: { variant: 'many-yours' },
  play: async ({ canvasElement }) => {
    const view = await openFindings(canvasElement);
    await expect(within(view).getByRole('button', { name: 'Go to the step' })).toBeInTheDocument();
  },
};
export const PolishFifteenYours: Story = {
  tags: ['visual'],
  args: { variant: 'many-yours', locale: 'pl' },
  play: PL_OPEN,
};

/** The closed ones could not be read: the open ones stay, the group offers Retry. */
export const ClosedNotRead: Story = {
  tags: ['visual'],
  args: { variant: 'closed-failed' },
  play: async ({ canvasElement }) => {
    const view = await openFindings(canvasElement);
    await userEvent.click(within(view).getByRole('button', { name: /Closed/ }));
    await expect(await within(view).findByRole('button', { name: 'Retry' })).toBeVisible();
  },
};

/** The agent stopped without a result. */
export const AgentStopped: Story = {
  tags: ['visual'],
  args: { variant: 'agent-stopped' },
  play: async ({ canvasElement }) => {
    await openFindings(canvasElement);
  },
};

/** The next step has not started. */
export const NotStarted: Story = {
  tags: ['visual'],
  args: { variant: 'not-started' },
  play: async ({ canvasElement }) => {
    await openFindings(canvasElement);
  },
};

/** A result waits for confirmation: what it says about findings is told as not decided yet. */
export const WaitsForConfirmation: Story = {
  tags: ['visual'],
  args: { variant: 'confirmation' },
  play: async ({ canvasElement }) => {
    const view = await openFindings(canvasElement);
    await expect(within(view).getByText('New, not confirmed yet')).toBeInTheDocument();
  },
};

/** The run's first findings, all in a result that waits: Now names them before the owner confirms. */
export const OnlyPending: Story = {
  tags: ['visual'],
  args: { variant: 'pending-only' },
  play: async ({ canvasElement }) => {
    await expect(
      await within(canvasElement).findByText('2 new findings, not confirmed yet', undefined, wait),
    ).toBeInTheDocument();
  },
};

export const OnlyPendingOpen: Story = {
  tags: ['visual'],
  args: { variant: 'pending-only' },
  play: async ({ canvasElement }) => {
    await openFindings(canvasElement);
  },
};

/** The agent's suspension waits for the owner: what its Confirm also changes in the findings. */
export const SuspensionWaits: Story = {
  tags: ['visual'],
  args: { variant: 'suspension' },
  play: async ({ canvasElement }) => {
    await expect(
      await within(canvasElement).findByText(/1 new, not confirmed yet/, undefined, wait),
    ).toBeInTheDocument();
    const view = await openFindings(canvasElement);
    await expect(
      within(view).getByText('If you confirm the result, it is to be verified'),
    ).toBeInTheDocument();
    await expect(within(view).getByText('New, not confirmed yet')).toBeInTheDocument();
  },
};

/** The commit before the next step failed: the introduction and the menu give the same reason. */
export const CommitFailed: Story = {
  tags: ['visual'],
  args: { variant: 'commit-failed' },
  play: async ({ canvasElement }) => {
    const view = await openFindings(canvasElement);
    await expect(within(view).getByText(/the commit failed/)).toBeInTheDocument();
  },
};

/** The owner chose Stash and it failed: the screen says that, not that a commit failed. */
export const StashFailed: Story = {
  tags: ['visual'],
  args: { variant: 'stash-failed' },
  play: async ({ canvasElement }) => {
    const view = await openFindings(canvasElement);
    await expect(within(view).getByText(/^Stashing the agent’s work failed/)).toBeInTheDocument();
    await expect(within(view).getByRole('button', { name: 'Go to the step' })).toBeInTheDocument();
  },
};

/** The owner reviews while another agent works in the checkout: nothing is asked of them. */
export const OtherAgent: Story = {
  tags: ['visual'],
  args: { variant: 'other-agent' },
  play: async ({ canvasElement }) => {
    const view = await openFindings(canvasElement);
    await expect(within(view).queryByText(/Your turn/)).toBeNull();
  },
};

/** The workflow ended with a finding left open: nothing can be decided any more. */
export const Ended: Story = {
  tags: ['visual'],
  args: { variant: 'ended' },
  play: async ({ canvasElement }) => {
    const view = await openFindings(canvasElement);
    await expect(within(view).queryByRole('button', { name: /^Actions for/ })).toBeNull();
    await expect(within(view).getAllByText('Left open when the workflow ended')).toHaveLength(2);
  },
};

/** Long Markdown, an unbroken path, code blocks and images: a closed row shows only their text. */
export const LongText: Story = {
  tags: ['visual'],
  args: { variant: 'long' },
  play: async ({ canvasElement }) => {
    const view = await openFindings(canvasElement);
    await expect(view.scrollWidth).toBeLessThanOrEqual(view.clientWidth);
    await expect(view.querySelector('[data-finding] :is(pre, img, a)')).toBeNull();
  },
};

/** The newest word on each closed row; the agent's dispute stays visible after the review answered it. */
export const DisputedThenNotFixed: Story = {
  tags: ['visual'],
  args: { variant: 'disputed-then-not-fixed' },
  play: async ({ canvasElement }) => {
    await openFindings(canvasElement);
  },
};
export const PolishDisputedThenNotFixed: Story = {
  tags: ['visual'],
  args: { variant: 'disputed-then-not-fixed', locale: 'pl' },
  play: PL_OPEN,
};

/** Only closed findings: Now counts them and keeps the way to them. */
export const OnlyClosed: Story = {
  tags: ['visual'],
  args: { variant: 'closed-only' },
  play: async ({ canvasElement }) => {
    await expect(
      await within(canvasElement).findByText('3 closed review findings', undefined, wait),
    ).toBeInTheDocument();
  },
};

/** The same row after the workflow ended. */
export const EndedOnlyClosed: Story = {
  tags: ['visual'],
  args: { variant: 'ended-closed' },
  play: OnlyClosed.play!,
};

/** Its screen: the closed ones are open at once, an accepted risk with its reason. */
export const OnlyClosedOpen: Story = {
  tags: ['visual'],
  args: { variant: 'ended-closed' },
  play: async ({ canvasElement }) => {
    const view = await openFindings(canvasElement);
    await expect(await within(view).findByText('F4 · Review · screens.md')).toBeInTheDocument();
  },
};

async function openDecision(canvasElement: HTMLElement, action: string) {
  const view = await openFindings(canvasElement);
  await userEvent.click(within(view).getByRole('button', { name: 'Actions for F2' }));
  await userEvent.click(await within(document.body).findByRole('menuitem', { name: action }));

  return within(document.body).findByRole('dialog');
}

/** The owner reviews: a finding's menu. */
export const FindingMenu: Story = {
  tags: ['visual'],
  args: { variant: 'your-review' },
  play: async ({ canvasElement }) => {
    const view = await openFindings(canvasElement);
    await userEvent.click(within(view).getByRole('button', { name: 'Actions for F2' }));
    const menu = await within(document.body).findByRole('menu');
    await waitFor(() => expect(menu).toBeVisible());
  },
};

/** Accept the risk, with its reason. */
export const AcceptRisk: Story = {
  tags: ['visual'],
  args: { variant: 'your-review' },
  play: async ({ canvasElement }) => {
    const dialog = await openDecision(canvasElement, 'Accept the risk');
    await userEvent.type(
      within(dialog).getByRole('textbox', { name: 'Reason' }),
      'Internal preview only. The session store is replaced before release.',
    );
  },
};

/** Reject as unfounded, submitted without a reason. */
export const RejectWithoutReason: Story = {
  tags: ['visual'],
  args: { variant: 'your-review' },
  play: async ({ canvasElement }) => {
    const dialog = await openDecision(canvasElement, 'Reject as unfounded');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Reject finding' }));
    await expect(within(dialog).getByText('Give a reason.')).toBeVisible();
  },
};

/** Cancel and Escape give the focus back to the button of the finding's menu. */
export const CancelReturnsFocus: Story = {
  tags: ['contract'],
  args: { variant: 'your-review' },
  play: async ({ canvasElement }) => {
    const dialog = await openDecision(canvasElement, 'Accept the risk');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    const opener = () => within(document.body).getByRole('button', { name: 'Actions for F2' });
    await waitFor(() => expect(opener()).toHaveFocus());

    await userEvent.keyboard('{Enter}');
    await userEvent.click(
      await within(document.body).findByRole('menuitem', { name: 'Reject as unfounded' }),
    );
    await within(document.body).findByRole('dialog');
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(opener()).toHaveFocus());
  },
};

/** After a decision the finding is closed and the introduction has the focus; its commit failed. */
export const DecidedNotCommitted: Story = {
  tags: ['visual'],
  args: { variant: 'your-review' },
  play: async ({ canvasElement }) => {
    const dialog = await openDecision(canvasElement, 'Accept the risk');
    await userEvent.type(within(dialog).getByRole('textbox', { name: 'Reason' }), 'Preview only.');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Accept the risk' }));
    await waitFor(
      () => expect(document.querySelector('[data-findings-intro]')).toHaveFocus(),
      wait,
    );
    await expect(
      within(document.body).queryByRole('button', { name: 'Actions for F2' }),
    ).toBeNull();
    await expect(within(document.body).getByText(/^Your decision is recorded/)).toBeVisible();
  },
};

async function openFinish(canvasElement: HTMLElement) {
  await userEvent.click(
    await within(canvasElement).findByRole('button', { name: 'Finish step' }, wait),
  );
  const dialog = await within(document.body).findByRole('dialog');
  await userEvent.click(within(dialog).getByRole('radio', { name: /^Approved/ }));

  return dialog;
}

/** Finish with a result that waits for findings: nothing is chosen for the owner. */
export const FinishReview: Story = {
  tags: ['visual'],
  args: { variant: 'your-review' },
  play: async ({ canvasElement }) => {
    const dialog = await openFinish(canvasElement);
    await expect(within(dialog).getAllByText('Choose an outcome')).toHaveLength(2);
  },
};

/** Twelve outcomes, some decided: the count, and a reason only where the outcome needs it. */
const decideSome =
  (labels: {
    finish: string;
    approved: RegExp;
    outcome: (id: string) => string;
    options: readonly [string, string];
  }): Story['play'] =>
  async ({ canvasElement }) => {
    await userEvent.click(
      await within(canvasElement).findByRole('button', { name: labels.finish }, wait),
    );
    const dialog = await within(document.body).findByRole('dialog');
    await userEvent.click(within(dialog).getByRole('radio', { name: labels.approved }));
    for (const [id, option] of [
      ['F5', labels.options[0]],
      ['F6', labels.options[0]],
      ['F7', labels.options[1]],
    ] as const) {
      await userEvent.click(within(dialog).getByRole('combobox', { name: labels.outcome(id) }));
      await userEvent.click(await within(document.body).findByRole('option', { name: option }));
    }

    await expect(dialog.querySelectorAll('[data-finish-findings] textarea')).toHaveLength(1);
    await userEvent.type(dialog.querySelector('[data-finish-findings] textarea')!, 'Preview only.');
    // Only the form scrolls: `scrollIntoView` would move the dialog's own clipped box too.
    const list = dialog.querySelector<HTMLElement>('[data-finish-findings]')!;
    let form = list.parentElement!;
    while (
      form.scrollHeight <= form.clientHeight ||
      getComputedStyle(form).overflowY === 'visible'
    ) {
      form = form.parentElement!;
    }

    form.scrollTop += list.getBoundingClientRect().top - form.getBoundingClientRect().top - 16;
  };

export const FinishTwelve: Story = {
  tags: ['visual'],
  args: { variant: 'many-finish' },
  play: decideSome({
    finish: 'Finish step',
    approved: /^Approved/,
    outcome: (id) => `Outcome of ${id}`,
    options: ['Verified', 'Risk accepted'],
  }),
};
export const PolishFinishTwelve: Story = {
  tags: ['visual'],
  args: { variant: 'many-finish', locale: 'pl' },
  play: decideSome({
    finish: 'Zakończ krok',
    approved: /^Approved/,
    outcome: (id) => `Co stało się z ${id}`,
    options: ['Zweryfikowana', 'Ryzyko zaakceptowane'],
  }),
};

/** One finding came without its data: no outcome for it, one Retry, and the footer says why. */
export const FinishUnread: Story = {
  tags: ['visual'],
  args: { variant: 'finish-unread' },
  play: async ({ canvasElement }) => {
    const dialog = await openFinish(canvasElement);
    await expect(within(dialog).queryByRole('combobox', { name: 'Outcome of F5' })).toBeNull();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Finish step' }));
    await expect(within(dialog).getByRole('button', { name: 'Retry' })).toHaveFocus();
  },
};

/** Finish submitted too early: what is missing is named at each finding. */
export const FinishReviewMissing: Story = {
  tags: ['visual'],
  args: { variant: 'your-review' },
  play: async ({ canvasElement }) => {
    const dialog = await openFinish(canvasElement);
    await userEvent.click(within(dialog).getByRole('combobox', { name: 'Outcome of F2' }));
    await userEvent.click(
      await within(document.body).findByRole('option', { name: 'Risk accepted' }),
    );
    await userEvent.click(within(dialog).getByRole('button', { name: 'Finish step' }));
    await expect(within(dialog).getByText('Give a reason.')).toBeInTheDocument();
    await expect(within(dialog).getByText('Choose what became of it.')).toBeInTheDocument();
  },
};

/** The screen in Polish. */
export const Polish: Story = {
  tags: ['visual'],
  args: { variant: 'your-review', locale: 'pl' },
  play: async ({ canvasElement }) => {
    await openFindings(canvasElement, 'Pokaż uwagi z review');
  },
};

/** A result that waits for confirmation, in Polish. */
export const PolishConfirmation: Story = {
  tags: ['visual'],
  args: { variant: 'confirmation', locale: 'pl' },
  play: async ({ canvasElement }) => {
    await openFindings(canvasElement, 'Pokaż uwagi z review');
  },
};

/** The same pending ones on the specification's Now, in Polish. */
export const PolishOnlyPending: Story = {
  tags: ['visual'],
  args: { variant: 'pending-only', locale: 'pl' },
};

export const PolishWaiting: Story = {
  tags: ['visual'],
  args: { variant: 'agent-working', locale: 'pl' },
  play: async ({ canvasElement }) => {
    await openFindings(canvasElement, 'Pokaż uwagi z review');
  },
};

const stillOpen: FindingSignal = {
  kind: 'still-open-after-fixes',
  step: 'review',
  findings: ['F2'],
  rounds: 2,
};
const samePlace: FindingSignal = {
  kind: 'same-place',
  step: 'review',
  findings: ['F1', 'F2', 'F9'],
  rounds: 3,
  place: 'src/session/refresh.ts',
};

/** The Overview of a Specification with a Task whose findings repeat. */
async function repeatedFindingWorkspace(signals: readonly FindingSignal[] = [stillOpen]) {
  const workspace = await controlCenterWorkspace('waiting');
  const { tasks } = workspace.sections;

  return tasks.state === 'available'
    ? {
        ...workspace,
        sections: {
          ...workspace.sections,
          tasks: {
            ...tasks,
            data: {
              ...tasks.data,
              attention: [
                ...(tasks.data.attention ?? []),
                {
                  id: 'task-findings.T-02',
                  kind: 'task' as const,
                  title: 'Token exchange endpoint and session cookie',
                  targetId: 'T-02',
                  priority: 'normal' as const,
                  reason: 'Finding F2 is still open.',
                  code: 'findings-repeat' as const,
                  stepTitle: 'Review',
                  actor: 'owner' as const,
                  action: 'review-findings' as const,
                  findingSignals: [...signals],
                },
              ],
            },
          },
        },
      }
    : workspace;
}

const repeatedFinding = {
  workspace: () => repeatedFindingWorkspace(),
  projection: () => controlCenterProjection('waiting'),
  taskList: (query: Parameters<typeof controlCenterTaskList>[1]) =>
    controlCenterTaskList('waiting', query),
  history: () => controlCenterHistory('waiting'),
  taskActions: () => ({
    ...projectionOf('agent-stopped'),
    findings: runFindings(undefined, { signals: [stillOpen] }),
  }),
  findings: () => findingList(),
};

/** Needs you names the finding that repeats; its action opens the Task's findings in place. */
export const RepeatedFinding: Story = {
  tags: ['visual'],
  render: () => <RoutedSpecificationApp source={repeatedFinding} />,
};

/** Another pattern, in Polish: blocking findings at one place in three rounds. */
const repeatedPlace = {
  ...repeatedFinding,
  workspace: () => repeatedFindingWorkspace([samePlace]),
};
export const PolishRepeatedPlace: Story = {
  tags: ['visual'],
  render: () => <RoutedSpecificationApp source={repeatedPlace} locale="pl" />,
};

export const RepeatedFindingOpen: Story = {
  ...RepeatedFinding,
  play: async ({ canvasElement }) => {
    const view = await openFindings(canvasElement);
    await expect(within(view).getByText('Still open after 2 reported fixes')).toBeInTheDocument();
    await waitFor(() => expect(view.querySelector('[data-finding="F2"]')).toHaveFocus());
  },
};

/** Two signals among fifteen findings: each named one says its reason; the one the sentence names is
 * open and has the focus, although another is earlier on the screen. */
const repeatedMany = {
  ...repeatedFinding,
  workspace: () => repeatedFindingWorkspace(repeatingSignals),
  taskActions: () => ({
    ...projectionOf('agent-stopped'),
    findings: runFindings(manyFindings(15, 5), { signals: [...repeatingSignals] }),
  }),
  history: () => findingsHistory(),
};
export const FromAttention: Story = {
  tags: ['visual'],
  render: () => <RoutedSpecificationApp source={repeatedMany} />,
  play: async ({ canvasElement }) => {
    const view = await openFindings(canvasElement);
    await expect(within(view).getByText('Still open after 3 reported fixes')).toBeInTheDocument();
    await expect(
      within(view).getAllByText('src/session/cookie.ts got blocking findings in 2 rounds'),
    ).toHaveLength(2);
    await expect(
      within(view).getByText(
        /^The agent stopped .* Some findings keep coming back\. Accept the risk/,
      ),
    ).toBeInTheDocument();
    await waitFor(() => expect(view.querySelector('[data-finding="F9"]')).toHaveFocus());
    await expect(within(view).getAllByRole('button', { name: /^Hide details/ })).toHaveLength(1);
  },
};
export const PolishFromAttention: Story = {
  tags: ['visual'],
  render: () => <RoutedSpecificationApp source={repeatedMany} locale="pl" />,
  play: PL_OPEN,
};

/** The same while an agent works: nothing can be decided now, and the introduction says when it can. */
const repeatedManyWorking = {
  ...repeatedMany,
  taskActions: () => ({
    ...projectionOf('agent-working'),
    findings: runFindings(manyFindings(15, 5), { signals: [...repeatingSignals] }),
  }),
};
export const FromAttentionWorking: Story = {
  tags: ['visual'],
  render: () => <RoutedSpecificationApp source={repeatedManyWorking} />,
  play: async ({ canvasElement }) => {
    const view = await openFindings(canvasElement);
    await waitFor(() => expect(view.querySelector('[data-finding="F9"]')).toHaveFocus());
    await expect(within(view).getByText(/you can decide about them once the agent/)).toBeVisible();
  },
};
export const PolishFromAttentionWorking: Story = {
  tags: ['visual'],
  render: () => <RoutedSpecificationApp source={repeatedManyWorking} locale="pl" />,
  play: PL_OPEN,
};

/** The same screen opened from Now: the introduction says what repeats and what can be done. */
export const Repeats: Story = {
  tags: ['visual'],
  args: { variant: 'repeats' },
  play: async ({ canvasElement }) => {
    await openFindings(canvasElement);
  },
};
export const PolishRepeats: Story = {
  tags: ['visual'],
  args: { variant: 'repeats', locale: 'pl' },
  play: PL_OPEN,
};
