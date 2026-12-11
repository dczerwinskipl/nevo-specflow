import { useMemo } from 'react';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { userEvent, within } from 'storybook/test';
import type { GateStatus, WorkflowActionProjection } from '@nevo/specflow-contracts/workflow';
import { RoutedSpecificationApp } from '../../features/tasks/overview/ControlCenterApp.stories-support';
import {
  earlyCatalogue,
  earlyDocumentApi,
  earlyProjection,
  earlyTaskList,
  earlyWorkspace,
} from '../../features/tasks/overview/overviewEarly.stories-support';
import { SPEC } from '../../features/tasks/execution/projections.stories-support';
import { TaskAuthoringFixture } from '../../features/tasks/pages/ProjectTaskAuthoring.stories';
import { taskDocumentApi } from '../../features/tasks/pages/ProjectTaskAuthoring.stories-support';
import type { DocumentApi } from '../../features/documents/api';
import {
  MOCK_SCOPE_GATE_ID,
  TaskScopeMockProvider,
  type TaskScopeMockState,
} from './TaskScopeMock.stories-support';

/*
 * MOCK (#361): task scope readiness, for owner acceptance (docs/ideas/specflow-ui/
 * task-scope-readiness/mock.md). Disposable: the real Specification and Task screens with the three
 * proposed additions switched on by a story-only context.
 */

type Locale = 'en' | 'pl';

/** The two drafts the breakdown created (the early-states fixture's). */
const drafts = [
  { taskId: 'cutoff-calibration', title: 'Calibrate and document the cutoff' },
  { taskId: 'fusion-cutoff', title: 'Drop vector-only hits below minSimilarity' },
] as const;

const scopeGate = (met: boolean): GateStatus => ({
  id: MOCK_SCOPE_GATE_ID,
  type: 'document',
  label: 'Every draft task has a prepared task.md',
  labelDeclared: false,
  documentType: 'task',
  requiredSections: [],
  scope: { kind: 'specification', specId: SPEC },
  status: met ? 'satisfied' : 'unsatisfied',
  ...(met ? {} : { reason: 'no-document' as const }),
});

/** Break the solution down with the two drafts and the breakdown's task scope gate. */
function breakdownProjection(gate: 'unmet' | 'met' | 'none'): WorkflowActionProjection {
  const base = earlyProjection('tasks-created');
  if (gate === 'none' || base.position.kind !== 'active' || !base.actions.finish) {
    return base;
  }

  const gates = [scopeGate(gate === 'met')];
  const transitions = base.actions.finish.transitions.map((transition) => ({
    ...transition,
    gates,
    ...(gate === 'unmet' ? { unavailable: 'gate-unsatisfied' as const } : {}),
  }));

  return {
    ...base,
    position: {
      ...base.position,
      exits: (base.position.exits ?? []).map((exit) => ({ ...exit, gates })),
    },
    actions: { ...base.actions, finish: { ...base.actions.finish, transitions } },
  };
}

function SpecificationScreen({
  gate,
  locale,
  mock,
}: {
  readonly gate: 'unmet' | 'met' | 'none';
  readonly locale: Locale;
  readonly mock: TaskScopeMockState;
}) {
  const source = useMemo(
    () => ({
      workspace: () => earlyWorkspace(gate === 'none' ? 'breakdown' : 'tasks-created'),
      projection: () =>
        gate === 'none' ? earlyProjection('breakdown') : breakdownProjection(gate),
      taskList: () => earlyTaskList(gate === 'none' ? 'breakdown' : 'tasks-created'),
      documents: earlyDocumentApi,
      catalogue: earlyCatalogue,
    }),
    [gate],
  );

  return (
    <TaskScopeMockProvider value={mock}>
      <RoutedSpecificationApp source={source} page="overview" locale={locale} />
    </TaskScopeMockProvider>
  );
}

interface MockArgs {
  readonly screen: 'specification' | 'task';
  readonly locale?: Locale;
  readonly gate?: 'unmet' | 'met' | 'none';
  readonly mock: TaskScopeMockState;
}

/** task.md as SpecFlow generates it: the title and the summary, nothing else. */
const initialContentApi: DocumentApi = {
  getDocument: (...args: Parameters<DocumentApi['getDocument']>) =>
    taskDocumentApi.getDocument(...args).then((document) =>
      args[1] === 'task'
        ? {
            ...document,
            content:
              '# Return users to where they were\n\nReturn users to the project, document and scroll position they had open before the identity provider redirected them away.\n',
          }
        : document,
    ),
};

function TaskScopeReadinessMock({ screen, locale = 'en', gate = 'unmet', mock }: MockArgs) {
  return screen === 'specification' ? (
    <SpecificationScreen gate={gate} locale={locale} mock={mock} />
  ) : (
    <TaskScopeMockProvider value={mock}>
      <TaskAuthoringFixture
        screen="task"
        scenario="draft-problems"
        sessions="none"
        baselineScope
        documentApi={initialContentApi}
        locale={locale}
      />
    </TaskScopeMockProvider>
  );
}

const meta = {
  title: 'SpecFlow/Screens/Task scope readiness (mock #361)',
  component: TaskScopeReadinessMock,
  parameters: { layout: 'fullscreen' },
} satisfies Meta<typeof TaskScopeReadinessMock>;
export default meta;
type Story = StoryObj<typeof meta>;

const body = (canvasElement: HTMLElement) => within(canvasElement.ownerDocument.body);

/** Opens New task from the breakdown's Now. */
async function openNewTask(canvasElement: HTMLElement, name = 'New task') {
  const [button] = await within(canvasElement).findAllByRole(
    'button',
    { name },
    { timeout: 10000 },
  );
  await userEvent.click(button!);
  await body(canvasElement).findByRole('dialog');
}

const scope = `## What

Drop vector-only hits whose similarity is below \`minSimilarity\` before the fusion step.

## Done when

- nonsense queries return no results;
- the top 10 of the evaluation queries is unchanged.`;

// ----- 1. New task: the optional Task scope field -----------------------------------------------

/** 1A (recommended): the field is always there, empty by default (empty = initial content). */
export const NewTaskFieldEmpty: Story = {
  args: { screen: 'specification', gate: 'none', mock: { newTask: { variant: 'field' } } },
  play: ({ canvasElement }) => openNewTask(canvasElement),
};
/** 1A with a written scope: it is sent as the Task's document. */
export const NewTaskFieldFilled: Story = {
  args: {
    screen: 'specification',
    gate: 'none',
    mock: {
      newTask: {
        variant: 'field',
        prefill: {
          taskId: 'fusion-cutoff',
          title: 'Drop vector-only hits below minSimilarity',
          summary: 'Vector-only hits under the cutoff no longer reach the results.',
          scope,
        },
      },
    },
  },
  play: ({ canvasElement }) => openNewTask(canvasElement),
};
export const NewTaskFieldPolish: Story = {
  args: { ...NewTaskFieldFilled.args, locale: 'pl' },
  play: ({ canvasElement }) => openNewTask(canvasElement, 'Nowe zadanie'),
};
/** 1B: the field behind a disclosure, collapsed. */
export const NewTaskDisclosure: Story = {
  args: { screen: 'specification', gate: 'none', mock: { newTask: { variant: 'disclosure' } } },
  play: ({ canvasElement }) => openNewTask(canvasElement),
};

// ----- 2. Task scope row: Use as scope ----------------------------------------------------------

const row = (
  state: NonNullable<TaskScopeMockState['scopeRow']>['state'],
  variant: 'inline' | 'button' = 'inline',
  extra: Partial<NonNullable<TaskScopeMockState['scopeRow']>> = {},
): MockArgs => ({
  screen: 'task',
  mock: {
    scopeRow: { variant, state, neededToFinish: 'Break the solution down', ...extra },
  },
});

/** 2A (recommended): "Use as scope" as a link after the state, on the label line. */
export const ScopeRowInline: Story = { args: row('baseline') };
/** 2B: a small secondary button beside the pencil. */
export const ScopeRowButton: Story = { args: row('baseline', 'button') };
/** No gate needs it (a quick manual Task): the state stays neutral; Use as scope is still offered. */
export const ScopeRowNoGate: Story = {
  args: { screen: 'task', mock: { scopeRow: { variant: 'inline', state: 'baseline' } } },
};
export const ScopeRowPending: Story = { args: row('pending') };
/** After Use as scope (or a save that changed the text): like any prepared scope. */
export const ScopeRowAccepted: Story = { args: row('accepted') };
export const ScopeRowAcceptedExpanded: Story = {
  args: row('accepted'),
  play: async ({ canvasElement }) => {
    await userEvent.click(
      await within(canvasElement).findByRole(
        'button',
        { name: 'Show task scope' },
        { timeout: 10000 },
      ),
    );
  },
};
/** The pencil opens the existing editor in the Secondary; the row is unchanged until a save. */
export const ScopeRowEditing: Story = {
  args: row('editing'),
  play: async ({ canvasElement }) => {
    await userEvent.click(
      await within(canvasElement).findByRole(
        'button',
        { name: 'Edit task scope' },
        { timeout: 10000 },
      ),
    );
    // The Secondary opens task.md; its own pencil switches to the source editor.
    await userEvent.click(
      await body(canvasElement).findByRole('button', { name: 'Edit document' }, { timeout: 10000 }),
    );
  },
};
/** Refused after the press (another change won the race): said in place, the action stays. */
export const ScopeRowRefusedBusy: Story = { args: row('refused-busy') };
/** The agent's uncommitted work holds task.md: said before any action, no pencil, no action. */
export const ScopeRowHeldByAgent: Story = {
  args: row('held-by-agent', 'inline', { heldStep: 'Break the solution down' }),
};
/** An archived Specification: the existing read-only note, no pencil, no action. */
export const ScopeRowArchived: Story = { args: row('archived') };
export const ScopeRowPolish: Story = { args: { ...row('baseline'), locale: 'pl' } };

// ----- 3. The breakdown's gate: draft Tasks with initial content only ---------------------------

const gateMock = (variant: 'links' | 'rows'): TaskScopeMockState => ({
  gate: { variant, failing: drafts },
});

/** 3A (recommended): Now's "Done when" lists the Tasks under the unmet gate, each a link. */
export const GateLinks: Story = {
  args: { screen: 'specification', gate: 'unmet', mock: gateMock('links') },
};
/** 3A, ⋯ opened: Finish step waits there, unavailable, with why (existing behaviour, unchanged). */
export const GateLinksFinishHeld: Story = {
  args: { screen: 'specification', gate: 'unmet', mock: gateMock('links') },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    // Finish step waits in ⋯ while the gate is unmet (as for every unmet gate without a fix).
    await userEvent.click(
      await canvas.findByRole('button', { name: 'Workflow operations' }, { timeout: 10000 }),
    );
  },
};
/** One Task left: the singular wording. */
export const GateLinksOneLeft: Story = {
  args: {
    screen: 'specification',
    gate: 'unmet',
    mock: { gate: { variant: 'links', failing: [drafts[1]] } },
  },
};
export const GateLinksPolish: Story = {
  args: { screen: 'specification', gate: 'unmet', mock: gateMock('links'), locale: 'pl' },
};
/** 3B: the gate line only counts; each Task row in Tasks carries the mark. */
export const GateRows: Story = {
  args: { screen: 'specification', gate: 'unmet', mock: gateMock('rows') },
};
/** Every draft prepared: the gate is a met check and Finish step leads again. */
export const GateMet: Story = {
  args: { screen: 'specification', gate: 'met', mock: { gate: { variant: 'links', failing: [] } } },
};
