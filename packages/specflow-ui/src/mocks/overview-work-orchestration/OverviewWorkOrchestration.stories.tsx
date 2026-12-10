import type { Meta, StoryObj } from '@storybook/react-vite';
import { BaselineOverview } from './Baseline.stories-support';
import { OverviewMock } from './OverviewMock.stories-support';

/*
 * PRESENTATION MOCK ONLY (docs/ideas/specflow-ui/overview-work-orchestration.md; design notes in the
 * owner's nevo-verify/overview-redesign/design-v4/design.md (copy: docs/ideas/specflow-ui/overview-work-orchestration/design.md)). Not production code: in-memory
 * Runtime fakes, no tests, no Chromatic snapshots. Real Nevo UI and SpecFlow components wherever
 * one shows the same thing; the mock's own composition only where the redesign changes it.
 * The viewport decides the layout (screenshots are taken at the device widths).
 */
const meta = {
  title: 'SpecFlow/Screens/Overview work orchestration (mock)',
  component: OverviewMock,
  parameters: { layout: 'fullscreen', chromatic: { disableSnapshot: true }, a11y: { test: 'off' } },
  args: {
    scenario: 'default',
    view: 'spec',
    heading: 'section',
    tasksMode: 'full',
    mobileOrder: 'sessions-first',
    progressText: 'b',
  },
} satisfies Meta<typeof OverviewMock>;
export default meta;
type Story = StoryObj<typeof meta>;

const SCENARIOS = [
  'default',
  'continuations',
  'git-blocker',
  'after-feedback',
  'running',
  'no-tasks',
  'many',
  'long-names',
  'stale',
  'sessions-failed',
  'confirm',
  'question',
  'interrupted',
  'unknown',
  'stopping',
  'on-hold',
  'several',
  'terminal',
];

/** Variant A, return after inactivity; the Controls switch scenario, view and the open decisions. */
export const Default: Story = {
  argTypes: {
    scenario: { control: 'select', options: SCENARIOS },
    view: { control: 'inline-radio', options: ['spec', 'task'] },
    heading: { control: 'inline-radio', options: ['section', 'none'] },
    progressText: { control: 'inline-radio', options: ['a', 'b', 'c', 'd'] },
    tasksMode: { control: 'inline-radio', options: ['full', 'preview'] },
    tasksCollapsed: { control: 'inline-radio', options: ['done', 'done-waiting'] },
    mobileOrder: { control: 'inline-radio', options: ['sessions-first', 'tasks-first'] },
    secondary: { control: 'inline-radio', options: [undefined, 'workflow', 'history'] },
    git: { control: 'inline-radio', options: ['clean', 'dirty', 'commit-failed'] },
    locale: { control: 'inline-radio', options: ['en', 'pl'] },
    breakpoint: { control: { type: 'number', min: 700, max: 1600, step: 8 } },
    sidebar: { control: { type: 'number', min: 280, max: 480, step: 8 } },
  },
};

const capture: { tags: string[] } = { tags: ['capture'] };

/* Specification Overview, variant A */
export const SpecContinuations: Story = { ...capture, args: { scenario: 'continuations' } };
/* Launch flow on one Task (T-07 after Changes requested): dialog → Starting… → creating → running. */
export const SpecLaunchSelectModel: Story = {
  ...capture,
  args: { scenario: 'after-feedback', launchFor: 'T-07' },
};
export const SpecLaunching: Story = {
  ...capture,
  args: { scenario: 'after-feedback', launching: 'T-07' },
};
export const SpecRunning: Story = { ...capture, args: { scenario: 'running' } };
export const SpecGitBlocker: Story = {
  ...capture,
  args: { scenario: 'git-blocker', git: 'dirty' },
};
export const SpecGitRepair: Story = {
  ...capture,
  args: { scenario: 'git-blocker', git: 'commit-failed', commitOpen: true },
};
export const SpecAfterFeedback: Story = { ...capture, args: { scenario: 'after-feedback' } };
export const SpecNoTasks: Story = { ...capture, args: { scenario: 'no-tasks' } };
export const SpecNoTasksLaunchSelectModel: Story = {
  ...capture,
  args: { scenario: 'no-tasks', launchFor: 'spec' },
};
export const SpecManyTasksFull: Story = {
  ...capture,
  args: { scenario: 'many', tasksMode: 'full' },
};
export const SpecManyTasksPreview: Story = {
  ...capture,
  args: { scenario: 'many', tasksMode: 'preview' },
};
export const SpecPreview: Story = { ...capture, args: { tasksMode: 'preview' } };
export const SpecLongNames: Story = { ...capture, args: { scenario: 'long-names' } };
export const SpecStale: Story = { ...capture, args: { scenario: 'stale' } };
export const SpecSessionsFailed: Story = { ...capture, args: { scenario: 'sessions-failed' } };
export const SpecWorkflowInspector: Story = { ...capture, args: { secondary: 'workflow' } };
export const SpecTasksFirst: Story = { ...capture, args: { mobileOrder: 'tasks-first' } };
export const SpecNowWithoutHeading: Story = { ...capture, args: { heading: 'none' } };
export const SpecPolish: Story = { ...capture, args: { locale: 'pl' } };

/* Attention states (M3): Needs you populated, the primary moves to the decision */
export const SpecConfirm: Story = { ...capture, args: { scenario: 'confirm' } };
export const SpecQuestion: Story = { ...capture, args: { scenario: 'question' } };
export const SpecInterrupted: Story = { ...capture, args: { scenario: 'interrupted' } };
export const SpecUnknownOutcome: Story = { ...capture, args: { scenario: 'unknown' } };
export const SpecStopping: Story = { ...capture, args: { scenario: 'stopping' } };
export const SpecOnHold: Story = { ...capture, args: { scenario: 'on-hold' } };
export const SpecSeveralNeedYou: Story = { ...capture, args: { scenario: 'several' } };
export const SpecTerminalTask: Story = { ...capture, args: { scenario: 'terminal' } };

/* Owner decisions */
export const SpecTasksWaitingCollapsed: Story = {
  ...capture,
  args: { tasksCollapsed: 'done-waiting' },
};
export const SpecBreakpoint1408: Story = { ...capture, args: { breakpoint: 1408, sidebar: 448 } };
export const SpecProgressPhaseOnly: Story = { ...capture, args: { progressText: 'b' } };
export const SpecProgressStepTrack: Story = { ...capture, args: { progressText: 'c' } };

/* Task Overview, variant A (the focus Task T-07), same scenarios as the Specification */
export const TaskReview: Story = { ...capture, args: { view: 'task' } };
export const TaskFinishChangesRequested: Story = {
  ...capture,
  args: { view: 'task', finish: 'changes-requested' },
};
export const TaskAfterFeedback: Story = {
  ...capture,
  args: { view: 'task', scenario: 'after-feedback' },
};
export const TaskLaunchSelectModel: Story = {
  ...capture,
  args: { view: 'task', scenario: 'after-feedback', launchFor: 'T-07' },
};
export const TaskRunning: Story = { ...capture, args: { view: 'task', scenario: 'running' } };
export const TaskWorkflowInspector: Story = {
  ...capture,
  args: { view: 'task', secondary: 'workflow' },
};
export const TaskConfirm: Story = { ...capture, args: { view: 'task', scenario: 'confirm' } };
export const TaskQuestion: Story = { ...capture, args: { view: 'task', scenario: 'question' } };
export const TaskInterrupted: Story = {
  ...capture,
  args: { view: 'task', scenario: 'interrupted' },
};
export const TaskUnknownOutcome: Story = {
  ...capture,
  args: { view: 'task', scenario: 'unknown' },
};
export const TaskStopping: Story = { ...capture, args: { view: 'task', scenario: 'stopping' } };
export const TaskOnHold: Story = { ...capture, args: { view: 'task', scenario: 'on-hold' } };
export const TaskTerminal: Story = { ...capture, args: { view: 'task', scenario: 'terminal' } };
export const TaskStale: Story = { ...capture, args: { view: 'task', scenario: 'stale' } };
export const TaskGitBlocker: Story = {
  ...capture,
  args: { view: 'task', scenario: 'git-blocker', git: 'dirty' },
};

/* v4 */
export const SpecProgressPhaseBar: Story = { ...capture, args: { progressText: 'd' } };
export const SpecProgressPhaseBarPolish: Story = {
  ...capture,
  args: { progressText: 'd', locale: 'pl' },
};
export const SpecProgressPhaseOnlyPolish: Story = {
  ...capture,
  args: { progressText: 'b', locale: 'pl' },
};
export const SpecLastCompletedManualOtherTask: Story = {
  ...capture,
  args: { scenario: 'manual-other' },
};
export const SpecLastCompletedSpecLevel: Story = { ...capture, args: { scenario: 'spec-latest' } };
export const SpecHistoryOpen: Story = { ...capture, args: { secondary: 'history' } };
export const SpecLongNamesWorkflowOpen: Story = {
  ...capture,
  args: { scenario: 'long-names', secondary: 'workflow' },
};
export const TaskScopeExpanded: Story = { ...capture, args: { view: 'task', scopeOpen: true } };
export const TaskManualOtherTask: Story = {
  ...capture,
  args: { view: 'task', scenario: 'manual-other' },
};

/* Current production Overview over the same fixture (comparison baseline) */
export const BaselineSpec: Story = {
  ...capture,
  render: () => <BaselineOverview scenario="default" />,
};
export const BaselineSpecManyTasks: Story = {
  ...capture,
  render: () => <BaselineOverview scenario="many" />,
};
