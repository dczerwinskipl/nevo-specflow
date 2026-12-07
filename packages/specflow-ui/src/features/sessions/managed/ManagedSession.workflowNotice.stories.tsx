import { useState, type ComponentProps, type ReactNode } from 'react';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, fn, within } from 'storybook/test';
import { RouterContextProvider, createMemoryHistory } from '@tanstack/react-router';
import type { SessionSnapshot } from '@nevo/specflow-contracts/sessions';
import type { WorkflowActionProjection } from '@nevo/specflow-contracts/workflow';
import { createSpecFlowRouter } from '../../../app/router';
import { builtInUiModuleRegistry } from '../../../app/ui-modules/builtInUiModules';
import { UiModulesProvider } from '../../../app/ui-modules/UiModulesProvider';
import { createSpecFlowAppServices } from '../../../services';
import { SPEC, TASK } from '../../tasks/execution/projections.stories-support';
import {
  agentAttemptProjection,
  type AttemptCase,
} from '../../tasks/execution/agent/agentAttempt.stories-support';
import { ManagedSession } from './ManagedSession';
import { fixtureSessionId } from './managedSession.stories-support';
import { genericSpecLevelContext } from './context/sessionContextFixtures';
import {
  Environment,
  NARROW_VIEWPORT,
  WIDE_VIEWPORT,
} from './managedSession.storyHelpers.stories-support';
import { attemptStoppedSnapshot, transcriptApi } from './managedSession.transcript.stories-support';

/**
 * `SpecFlow/Screens/Managed Session/Workflow step`: the Session an agent works in for a workflow
 * step (workflow-execution.md "Continue from the agent's Session"). Once its agent stopped, the
 * notice above the Composer offers what the step's Now block offers for it: Resume agent, or why it
 * cannot; a step that goes on in another Session leads there instead.
 */
type Notice = 'stopped' | 'refused' | 'elsewhere';

/** The Task's projection: its agent's attempt works in this Session, or (elsewhere) in another. */
function projectionOf(notice: Notice): WorkflowActionProjection {
  const projection = agentAttemptProjection(
    (notice === 'refused' ? 'continue-refused' : 'stopped') satisfies AttemptCase,
  );

  return {
    ...projection,
    agentAttempt: {
      ...projection.agentAttempt!,
      sessionId: notice === 'elsewhere' ? 's-implementation-2' : fixtureSessionId,
    },
  };
}

/** The Session of the Task's Implementation after its agent stopped, nothing left unsent. */
function stoppedSession(): SessionSnapshot {
  const served = attemptStoppedSnapshot();

  return {
    ...served,
    session: {
      ...served.session,
      title: 'Implementation · attempt 2',
      agentStep: {
        stepId: 'implement',
        stepTitle: 'Implementation',
        attempt: 2,
        taskId: TASK,
        taskTitle: 'Token exchange endpoint and session cookie',
      },
      agentAttempt: { ...served.session.agentAttempt!, messages: [] },
    },
  };
}

/** The application's Router dependencies and UI modules, with the Task's workflow projection. */
function WorkflowEnvironment({ notice, children }: { notice: Notice; children: ReactNode }) {
  const [router] = useState(() => {
    const defaults = createSpecFlowAppServices();

    return createSpecFlowRouter(
      createMemoryHistory({ initialEntries: [`/sessions/${fixtureSessionId}`] }),
      createSpecFlowAppServices({
        taskAuthoringApi: {
          ...defaults.taskAuthoringApi,
          taskActions: () => Promise.resolve(projectionOf(notice)),
        },
        workflowExecutionApi: {
          ...defaults.workflowExecutionApi,
          startAgentExecution: () => new Promise(() => undefined),
        },
      }),
    );
  });

  return (
    <RouterContextProvider router={router}>
      <UiModulesProvider modules={builtInUiModuleRegistry}>{children}</UiModulesProvider>
    </RouterContextProvider>
  );
}

type StoryArgs = ComponentProps<typeof ManagedSession> & { readonly notice: Notice };

const meta = {
  title: 'SpecFlow/Screens/Managed Session/Workflow step',
  component: ManagedSession,
  render: ({ notice: _notice, ...args }) => <ManagedSession {...args} />,
  parameters: { layout: 'fullscreen' },
  argTypes: {
    notice: { control: 'inline-radio', options: ['stopped', 'refused', 'elsewhere'] },
  },
  decorators: [
    (Story, { args }) => (
      <Environment>
        <WorkflowEnvironment notice={args.notice}>
          <Story />
        </WorkflowEnvironment>
      </Environment>
    ),
  ],
  args: {
    sessionId: fixtureSessionId,
    owner: 'workflow-step-story',
    api: transcriptApi(stoppedSession()),
    sessionContext: genericSpecLevelContext(),
    workflowSpecification: { specId: SPEC, collection: 'current' },
    notice: 'stopped',
    onOpenSpecification: fn(),
    onOpenDocuments: fn(),
  },
} satisfies Meta<StoryArgs>;
export default meta;
type Story = StoryObj<typeof meta>;

/** The agent stopped: Resume agent here, and a note goes through the Composer. */
export const Default: Story = {
  args: { notice: 'stopped' },
  globals: WIDE_VIEWPORT,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const notice = await canvas.findByRole('region', { name: 'Implementation' });
    await expect(notice).toHaveTextContent('Podejście 2 · agent zatrzymał się bez wyniku');
    await expect(within(notice).getByRole('button', { name: 'Wznów agenta' })).toBeEnabled();
    await expect(notice).toHaveTextContent('napisz ją poniżej i wyślij');
  },
};

/** The same at 375 px: the actions wrap under the line. */
export const StoppedMobile: Story = {
  tags: ['contract'],
  args: { notice: 'stopped', owner: 'workflow-step-story-mobile' },
  globals: NARROW_VIEWPORT,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const notice = await canvas.findByRole('region', { name: 'Implementation' });
    await expect(within(notice).getByRole('button', { name: 'Wznów agenta' })).toBeVisible();
  },
};

/** Continue is refused (files changed since the agent stopped): the reason, no Resume agent. */
export const ContinueRefused: Story = {
  tags: ['contract'],
  args: { notice: 'refused', owner: 'workflow-step-story-refused' },
  globals: WIDE_VIEWPORT,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const notice = await canvas.findByRole('region', { name: 'Implementation' });
    await expect(within(notice).getByRole('button', { name: 'Wznów agenta' })).toBeDisabled();
    await expect(notice).toHaveTextContent('od jego zatrzymania zmieniły się 2 pliki');
  },
};

/** The step goes on in another Session: the way there, no action here. */
export const OtherSession: Story = {
  tags: ['contract'],
  args: { notice: 'elsewhere', owner: 'workflow-step-story-elsewhere' },
  globals: WIDE_VIEWPORT,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(await canvas.findByText(/Ten krok jest kontynuowany w innej sesji/)).toBeVisible();
    await expect(canvas.getByRole('button', { name: 'Otwórz tamtą sesję' })).toBeVisible();
    await expect(canvas.queryByRole('button', { name: 'Wznów agenta' })).toBeNull();
  },
};
