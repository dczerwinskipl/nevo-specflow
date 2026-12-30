import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, userEvent, waitFor, within } from 'storybook/test';
import { agentAttemptProjection, pinStoryClock } from '../agent/agentAttempt.stories-support';
import { stillUnknownAnswer } from '../agent/checkTurnOutcome.test-support';
import { findingList, findingsHistory, runFindings } from '../findings/findings.stories-support';
import { openFindings, wait } from '../findings/openFindings.stories-support';
import { taskWorkflowProjection } from '../projections.stories-support';
import { gitDuringOperation } from '../ProjectWorkflowExecution.stories-support';
import { controlCenterProjection } from '../../overview/controlCenter.stories-support';
import type { ControlCenterSource } from '../../overview/ControlCenterApp.stories-support';
import { AutomationScreen, CHOSEN, type AutomationFixture } from './automation.stories-support';
import { settleViewport } from '../../../../test-support/viewportSettle.stories-support';
import { bareReviewHistory, sentBackFindings, sentBackSignals } from './sentBack.stories-support';

/** Automation of a Specification on the Overview, the Tasks page and in its panel. */
const meta = {
  title: 'SpecFlow/Tasks/Automation',
  component: AutomationScreen,
  tags: ['!autodocs', 'visual'],
  parameters: { layout: 'fullscreen' },
  args: { scenario: 'automationOn', automation: { standing: { kind: 'running' } } },
  argTypes: { locale: { control: 'inline-radio', options: ['en', 'pl'] } },
  beforeEach: pinStoryClock,
} satisfies Meta<typeof AutomationScreen>;
export default meta;
type Story = StoryObj<typeof meta>;

const OFF: AutomationFixture = { state: 'off', tasks: [] };
const press = async (root: HTMLElement, name: RegExp) =>
  userEvent.click(await within(root).findByRole('button', { name }, wait));
const openPanel = async (canvasElement: HTMLElement) => {
  await press(canvasElement, /^(Automate tasks|Automatyzuj zadania|Automation is|Automatyzacja)/);

  return waitFor(() => {
    const panel = document.querySelector<HTMLElement>('[data-automation-panel] fieldset');
    if (!panel) {
      throw new Error('the panel is not read yet');
    }

    return document.querySelector<HTMLElement>('[data-automation-panel]')!;
  }, wait);
};

const tick = async (panel: HTMLElement, name: RegExp) =>
  userEvent.click(await within(panel).findByRole('checkbox', { name }, wait));

const checkout = (files: readonly string[]): ControlCenterSource['git'] => ({
  state: () =>
    Promise.resolve({
      git: 'on',
      canCommit: true,
      canViewWorktree: true,
      branch: 'feature/nevo-3-single-sign-on',
      revision: 'revision',
      files: files.map((path) => ({ path, status: 'M' as const, kind: 'outside' as const })),
      attempts: [],
      waits:
        files.length > 0 ? { runWithAgent: 'uncommitted-files', close: 'uncommitted-files' } : {},
    }),
  commit: () => new Promise(() => undefined),
});
const CHANGED = ['src/auth/sign-in.tsx', 'src/auth/redirect.ts'];

export const OffOverview: Story = { args: { scenario: 'automationOff', automation: OFF } };
export const OffTasks: Story = { args: { ...OffOverview.args, page: 'tasks' } };
export const Choose: Story = {
  args: { scenario: 'automationOffIdle', automation: OFF, page: 'tasks' },
  play: async ({ canvasElement }) => {
    const panel = await openPanel(canvasElement);
    await tick(panel, /^(Select all|Zaznacz wszystkie)/);
  },
};
/** The primary is pressed without a chosen Task. */
export const ChooseNone: Story = {
  args: Choose.args!,
  play: async ({ canvasElement }) => {
    await press(await openPanel(canvasElement), /^(Switch automation on|Włącz automatyzację)/);
  },
};
export const ChooseWithObstacles: Story = {
  args: { scenario: 'automationOffDecision', automation: OFF },
  play: async ({ canvasElement }) => {
    const panel = await openPanel(canvasElement);
    await tick(panel, /^(Select all|Zaznacz wszystkie)/);
    await tick(panel, /^Sign-in button/);
  },
};
export const Running: Story = {};
export const RunningTasks: Story = { args: { page: 'tasks' } };
/** Without `spec.manage`: the state shows, nothing switches it. */
export const RunningViewer: Story = { args: { mayChange: false } };
/** The Task the agent works on is unticked. */
export const ChangeWhileOn: Story = {
  args: { page: 'tasks' },
  play: async ({ canvasElement }) => {
    await tick(await openPanel(canvasElement), /^Sign-in button/);
  },
};
/** Somebody else added T-06 while the owner took T-03 out: both changes are ticked, nothing is saved. */
export const ChangeRefused: Story = {
  args: { page: 'tasks', changedMeanwhile: [...CHOSEN, 'T-06'] },
  play: async ({ canvasElement }) => {
    const panel = await openPanel(canvasElement);
    await tick(panel, /^Sign-in button/);
    await press(panel, /^(Save|Zapisz)$/);
    await within(panel).findByRole('alert', {}, wait);
  },
};
/** The Task somebody else added is not in the list, which cannot be read again: Save waits. */
export const ChangeListUnread: Story = {
  args: { ...ChangeRefused.args, listBehind: true },
  play: async ({ canvasElement }) => {
    const panel = await openPanel(canvasElement);
    await press(panel, /^(Save|Zapisz)$/);
    await within(panel).findByRole('button', { name: /^(Retry|Spróbuj ponownie)$/ }, wait);
    await expect(within(panel).getByRole('button', { name: /^(Save|Zapisz)$/ })).toBeDisabled();
  },
};
export const Question: Story = {
  args: {
    scenario: 'automationQuestion',
    automation: { standing: { kind: 'waiting', cause: 'agent-asks', source: 'T-03' } },
  },
};
/** The decision holds only what comes next: the agent finishes its step first. */
export const Decision: Story = {
  args: {
    scenario: 'automationOffDecision',
    automation: { standing: { kind: 'waiting', cause: 'decision-request', source: 'note' } },
  },
};

const sentBack: AutomationFixture = {
  standing: { kind: 'running' },
  needsYou: [{ taskId: 'T-05', cause: 'findings-repeat' }],
};
const sentBackSource: Partial<ControlCenterSource> = {
  taskActions: () => ({
    ...taskWorkflowProjection('ready-agent'),
    findings: runFindings(sentBackFindings, { signals: [...sentBackSignals] }),
  }),
  findings: () => findingList(sentBackFindings),
  history: () => findingsHistory(),
};
export const SentBack: Story = {
  args: { scenario: 'automationReturned', automation: sentBack, extend: sentBackSource },
};
export const SentBackTasks: Story = { args: { ...SentBack.args, page: 'tasks' } };
/** Every finding as its row: the one the sentence leads to is closed again. */
export const SentBackFindings: Story = {
  ...SentBack,
  play: async ({ canvasElement }) => {
    const view = await openFindings(canvasElement, /^(View findings|Pokaż uwagi z review)/);
    await press(view, /^(Hide details|Ukryj szczegóły)/);
  },
};
/** Three returns without a recorded finding: the row opens the last result of the review. */
export const SentBackNoFindings: Story = {
  args: {
    scenario: 'automationBare',
    automation: sentBack,
    extend: { history: bareReviewHistory },
  },
};
export const SentBackLastResult: Story = {
  ...SentBackNoFindings,
  play: async ({ canvasElement }) => {
    // Last completed offers the same result under the same name.
    const row = await waitFor(() => {
      const found = canvasElement.querySelector<HTMLElement>(
        '[data-now-row="attention:findings-repeat"]',
      );
      if (!found) {
        throw new Error('no row yet');
      }

      return found;
    }, wait);
    await press(row, /^(View result|Zobacz wynik)/);
  },
};
export const Limit: Story = {
  args: {
    scenario: 'automationLimit',
    automation: { standing: { kind: 'stopped', cause: 'provider-limit', source: 'T-03' } },
  },
};
/** Nothing can start or be committed in the checkout until the outcome is known. */
export const AgentUnknown = {
  args: {
    scenario: 'automationAgentUnknown',
    automation: { standing: { kind: 'stopped', cause: 'agent-outcome-unknown', source: 'T-03' } },
    extend: { git: checkout(CHANGED) },
  },
} satisfies Story;
/** A check of the outcome under way, then one that proved nothing. */
const checkedOn = (checkOutcome: ControlCenterSource['checkOutcome']): Story => ({
  args: {
    ...AgentUnknown.args,
    extend: {
      ...AgentUnknown.args.extend,
      checkOutcome,
      taskActions: () => agentAttemptProjection('unknown'),
    },
  },
  play: async ({ canvasElement }) => {
    await userEvent.click(
      await within(canvasElement).findByRole(
        'button',
        { name: /^(Check outcome|Sprawdź wynik)$/ },
        wait,
      ),
    );
  },
});
/** The (i) beside the state: it is not part of the row's link, and the keyboard opens it. */
export const AgentUnknownHint: Story = {
  args: AgentUnknown.args,
  play: async ({ canvasElement }) => {
    (
      await within(canvasElement).findByRole(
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
export const AgentUnknownChecking: Story = checkedOn(() => new Promise(() => undefined));
/** On a phone the row keeps its layout while it checks: the button does not jump beside the text. */
export const AgentUnknownCheckingPhone: Story = {
  args: AgentUnknownChecking.args!,
  play: async ({ canvasElement }) => {
    try {
      await settleViewport(390, 844);
      const check = await within(canvasElement).findByRole(
        'button',
        { name: 'Check outcome' },
        wait,
      );
      const fromTitle = (button: HTMLElement) => {
        const row = button.closest<HTMLElement>('[data-now-row]')!;

        return Math.round(button.getBoundingClientRect().top - row.getBoundingClientRect().top);
      };

      const before = fromTitle(check);
      await userEvent.click(check);
      const checking = await within(canvasElement).findByRole(
        'button',
        { name: 'Checking…' },
        wait,
      );
      await expect(checking).toBeDisabled();
      await expect(fromTitle(checking)).toBe(before);
    } finally {
      await settleViewport();
    }
  },
};
export const AgentStillUnknown: Story = checkedOn(() => Promise.reject(stillUnknownAnswer()));
export const AgentUnknownTasks: Story = { args: { ...AgentUnknown.args, page: 'tasks' } };
/** An attempt of another clone, or whose record was removed: the owner takes it over on its page. */
export const AgentUnrecorded: Story = {
  args: {
    scenario: 'automationUnrecorded',
    automation: { standing: { kind: 'stopped', cause: 'agent-outcome-unknown', source: 'T-03' } },
  },
};
/** The owner returned it by hand: its start is theirs. */
export const LeftToOwner: Story = {
  args: {
    scenario: 'automationBetween',
    automation: {
      tasks: ['T-03', 'T-04', 'T-07'],
      standing: { kind: 'waiting', cause: 'tasks-need-you' },
      needsYou: [{ taskId: 'T-03', cause: 'owner-action' }],
    },
  },
};
/** For who may not see limits. */
export const Unavailable: Story = {
  args: {
    scenario: 'automationIdle',
    automation: { standing: { kind: 'stopped', cause: 'agent-unavailable' } },
  },
};
/** A cause this client does not name yet still says that automation stopped. */
export const UnknownCause: Story = {
  args: {
    scenario: 'automationIdle',
    automation: { standing: { kind: 'stopped', cause: 'a-newer-cause' as 'start-refused' } },
  },
};
export const Unreadable: Story = {
  args: {
    scenario: 'automationIdle',
    automation: { standing: { kind: 'stopped', cause: 'look-failed' } },
  },
};
/** The saved state is damaged: nobody switched automation off, so the page does not read so. */
export const SettingsDamaged: Story = {
  args: {
    scenario: 'automationIdle',
    automation: { state: 'unreadable', unreadable: 'damaged', tasks: [] },
  },
};
export const SettingsDamagedTasks: Story = { args: { ...SettingsDamaged.args, page: 'tasks' } };
/** The file could not be opened just now: there is nothing to choose, and it is read again. */
export const SettingsNotRead: Story = {
  args: {
    scenario: 'automationIdle',
    automation: { state: 'unreadable', unreadable: 'read-failed', tasks: [] },
  },
};
/** Paused while a start was under way: it can still end in a working agent. */
export const Pausing: Story = {
  args: {
    scenario: 'automationIdle',
    automation: { state: 'paused', pausedBy: 'owner', starting: true },
  },
};
export const Paused: Story = { args: { automation: { state: 'paused', pausedBy: 'owner' } } };
/** The operation is named above the row; Continue is back when it ends. */
export const PausedDuringMerge: Story = {
  args: { ...Paused.args, extend: { git: gitDuringOperation('merge') } },
};
/** The list stays readable; the operation stands where Save stood. */
export const PanelDuringMerge: Story = {
  args: { ...PausedDuringMerge.args, page: 'tasks' },
  play: async ({ canvasElement }) => {
    const panel = within(await openPanel(canvasElement));
    await panel.findByRole('button', { name: /^(Open repository|Otwórz repozytorium)$/ }, wait);
    await expect(panel.queryByRole('button', { name: /^(Save|Zapisz)$/ })).toBeNull();
  },
};
export const PausedNoAgent: Story = {
  args: { scenario: 'automationIdle', automation: { state: 'paused', pausedBy: 'owner' } },
};

const returnedToSolution = (): ReturnType<ControlCenterSource['projection']> => {
  const base = controlCenterProjection('changes-requested');
  if (base.position.kind !== 'ready' || !base.outline) {
    return base;
  }

  return {
    ...base,
    outline: {
      ...base.outline,
      current: { step: 'solution', title: 'Solution', position: 3 },
      next: { step: 'breakdown', title: 'Break the solution down', position: 4 },
    },
    position: {
      ...base.position,
      next: {
        ...base.position.next,
        step: { ...base.position.next.step, id: 'solution', title: 'Solution' },
      },
    },
    handoff: {
      kind: 'return',
      at: '2026-12-15T11:40:00Z',
      feedback: 'Deleted pages need a landing rule of their own.',
    },
    actions: { start: { step: 'solution', firstStart: false } },
  };
};

const returned: AutomationFixture = { state: 'paused', pausedBy: 'specification-returned' };
export const PausedByReturn: Story = {
  args: {
    scenario: 'automationIdle',
    automation: returned,
    extend: { projection: returnedToSolution },
  },
};
/** After the return, once the Tasks can start again. */
export const TasksReadyAgain: Story = {
  args: { scenario: 'automationIdle', automation: returned },
};
export const Finished: Story = {
  args: {
    scenario: 'automationDone',
    automation: { state: 'off', standing: { kind: 'finished' } },
    extend: { git: checkout([]) },
  },
};
export const OneMissing: Story = {
  args: {
    scenario: 'automationStuck',
    automation: {
      tasks: ['T-04', 'T-05', 'T-06', 'T-07', 'T-08', 'T-10'],
      standing: { kind: 'cannot-go-on' },
      missing: ['T-03'],
    },
  },
};
/** The longest name of the page's button: on a phone it wraps with New task. */
export const OneMissingTasks: Story = { args: { ...OneMissing.args, page: 'tasks' } };
export const SeveralMissing: Story = {
  args: {
    scenario: 'automationStuckSeveral',
    automation: {
      tasks: ['T-04', 'T-06', 'T-07', 'T-08', 'T-09', 'T-10'],
      standing: { kind: 'cannot-go-on' },
      missing: ['T-03', 'T-05'],
    },
  },
};
/** Its button opens the panel with the missing Tasks ticked; nothing is sent before Save. */
export const SeveralMissingPanel: Story = {
  ...SeveralMissing,
  play: async ({ canvasElement }) => press(canvasElement, /^(Choose tasks…|Wybierz zadania…)/),
};
/** The fullest day: a decision, a Task sent back 3 times and one that cannot start, long titles. */
export const Fullest: Story = {
  args: {
    scenario: 'automationFullest',
    automation: {
      standing: { kind: 'running' },
      needsYou: sentBack.needsYou!,
    },
  },
};
