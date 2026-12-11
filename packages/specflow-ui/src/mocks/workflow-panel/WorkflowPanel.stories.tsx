import type { Meta, StoryObj } from '@storybook/react-vite';
import { SCENARIOS } from './fixtures.stories-support';
import { WorkflowPanelMock } from './Screens.stories-support';

/*
 * PRESENTATION MOCK ONLY (design notes: the owner's nevo-verify/overview-redesign/workflow-panel/
 * design.md). The Workflow panel as one vertical stepper, and the Task screen's reduced NOW. Not
 * production code: static fixtures, no tests, no Chromatic snapshots. The viewport decides the
 * layout: Secondary panel on split layouts, its own screen with Back on Narrow.
 */
const meta = {
  title: 'SpecFlow/Screens/Workflow panel (mock)',
  component: WorkflowPanelMock,
  parameters: { layout: 'fullscreen', chromatic: { disableSnapshot: true }, a11y: { test: 'off' } },
  args: { scenario: 'task-simple', panel: true },
  argTypes: {
    screen: { control: 'inline-radio', options: [undefined, 'spec', 'task', 'sessions', 'tasks'] },
    day: { control: 'inline-radio', options: ['ordinary', 'busy'] },
    scenario: { control: 'select', options: SCENARIOS },
    held: {
      control: 'select',
      options: [
        undefined,
        'stale',
        'attempt-commit',
        'agent-stopping',
        'outcome-unknown',
        'return-requested',
      ],
    },
    locale: { control: 'inline-radio', options: ['en', 'pl'] },
  },
} satisfies Meta<typeof WorkflowPanelMock>;
export default meta;
type Story = StoryObj<typeof meta>;

const capture: { tags: string[] } = { tags: ['capture'] };

/** The owner's sketch: Build and review, Implementation attempt 1, the owner works on it. */
export const TaskSimple: Story = { ...capture };
/** Implementation attempt 2 after Review asked for changes; the agent works on it. */
export const TaskRework: Story = { ...capture, args: { scenario: 'task-rework' } };
/** Review's result waits for the owner's confirmation (decided in NOW, not here). */
export const TaskConfirm: Story = { ...capture, args: { scenario: 'task-confirm' } };
/** Return held: the agent's work waits for its commit. */
export const TaskReturnHeld: Story = {
  ...capture,
  args: { scenario: 'task-rework', held: 'attempt-commit' },
};
export const TaskReturnHeldStopping: Story = {
  ...capture,
  args: { scenario: 'task-rework', held: 'agent-stopping' },
};
export const TaskReturnHeldUnknown: Story = {
  ...capture,
  args: { scenario: 'task-rework', held: 'outcome-unknown' },
};
export const TaskReturnHeldRequested: Story = {
  ...capture,
  args: { scenario: 'task-rework', held: 'return-requested' },
};
export const TaskReturnHeldStale: Story = {
  ...capture,
  args: { scenario: 'task-rework', held: 'stale' },
};
/** The existing Return dialog, opened from the panel (two targets: Design, or start again). */
export const TaskReturnDialog: Story = {
  ...capture,
  args: { scenario: 'task-rework', returnOpen: true },
};
export const TaskDefinitionDetails: Story = {
  ...capture,
  args: { scenario: 'task-simple', detailsOpen: true },
};
export const TaskLongNames: Story = { ...capture, args: { scenario: 'task-long-names' } };
export const TaskPolish: Story = { ...capture, args: { scenario: 'task-rework', locale: 'pl' } };
/* Whole screens after the owner's visual review (ordinary day first). */
export const SpecOrdinaryDay: Story = {
  ...capture,
  args: { scenario: 'spec-waiting', panel: false, day: 'ordinary' },
};
export const SpecBusy: Story = {
  ...capture,
  args: { scenario: 'spec-waiting', panel: false, day: 'busy' },
};
export const SpecOrdinaryDayPolish: Story = {
  ...capture,
  args: { scenario: 'spec-waiting', panel: false, day: 'ordinary', locale: 'pl' },
};
/** Variant B (owner decision F2): the Overview in one column, Secondary's sections after Main. */
export const SpecOrdinaryDayOneColumn: Story = {
  ...capture,
  args: { scenario: 'spec-waiting', panel: false, day: 'ordinary', oneColumn: true },
};
export const SpecBusyOneColumn: Story = {
  ...capture,
  args: { scenario: 'spec-waiting', panel: false, day: 'busy', oneColumn: true },
};
export const SpecOrdinaryDayDark: Story = {
  ...capture,
  globals: { theme: 'dark' },
  args: { scenario: 'spec-waiting', panel: false, day: 'ordinary' },
};
export const SpecBeforeTasks: Story = {
  ...capture,
  args: { scenario: 'spec-review-branch', panel: false },
};
/** The Tasks page: the same group header and row as the Overview's Tasks section. */
export const TasksPageOrdinary: Story = {
  ...capture,
  args: { scenario: 'spec-waiting', screen: 'tasks', panel: false },
};
/** The Task screen, ordinary day: the agent works on Implementation. */
export const TaskScreenOrdinary: Story = {
  ...capture,
  args: { scenario: 'task-ordinary', panel: false },
};
export const TaskScreenRework: Story = {
  ...capture,
  args: { scenario: 'task-rework', panel: false },
};
export const TaskScreenConfirm: Story = {
  ...capture,
  args: { scenario: 'task-confirm', panel: false },
};
export const TaskScreenPolish: Story = {
  ...capture,
  args: { scenario: 'task-ordinary', panel: false, locale: 'pl' },
};
export const TaskWorkflowOrdinary: Story = { ...capture, args: { scenario: 'task-ordinary' } };
/** The Sessions page filtered to T-04; the chip removes the filter. */
export const SessionsFilteredByTask: Story = {
  ...capture,
  args: { scenario: 'spec-waiting', screen: 'sessions', panel: false },
};

/** The Specification at the wait step, with what today's reads carry. */
export const SpecWaiting: Story = { ...capture, args: { scenario: 'spec-waiting' } };
export const SpecWaitingReturnDialog: Story = {
  ...capture,
  args: { scenario: 'spec-waiting', returnOpen: true },
};
/** Reached by the owner's return from the wait: Break the solution down, attempt 3. */
export const SpecByReturn: Story = { ...capture, args: { scenario: 'spec-by-return' } };
/** One step, three results (branching). */
export const SpecReviewBranch: Story = { ...capture, args: { scenario: 'spec-review-branch' } };
export const SpecPolish: Story = { ...capture, args: { scenario: 'spec-waiting', locale: 'pl' } };
