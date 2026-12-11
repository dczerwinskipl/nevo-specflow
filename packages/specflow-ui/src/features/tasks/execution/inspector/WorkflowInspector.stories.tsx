import { useMemo } from 'react';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, fn, userEvent, within } from 'storybook/test';
import { QueryClientProvider } from '@tanstack/react-query';
import type { WorkflowActionProjection, WorkflowHistory } from '@nevo/specflow-contracts/workflow';
import { createSpecFlowQueryClient } from '../../../../app/queryClient';
import { StoryLocalization } from '../../../../i18n/StoryLocalization';
import { createSpecFlowAppServices } from '../../../../services';
import { TestServicesRouterContext } from '../../../../../test-support/app/TestServicesRouterContext';
import type { WorkflowExecutionApi } from '../api';
import { SPEC, TASK } from '../projections.stories-support';
import type { InspectorTaskWork } from './CurrentStepCard';
import { outlineSteps, type InspectorStep } from './inspectorModel';
import { WorkflowInspector } from './WorkflowInspector';
import {
  specConfirm,
  specWaiting,
  taskCompleted,
  taskRework,
  taskSimple,
  taskSteps,
} from './WorkflowInspector.stories-support';

type Scenario =
  | 'task-simple'
  | 'task-rework'
  | 'task-completed'
  | 'task-stopping'
  | 'task-return-requested'
  | 'spec-waiting'
  | 'spec-confirm';

function read(scenario: Scenario): {
  readonly projection: WorkflowActionProjection;
  readonly history: WorkflowHistory;
  readonly steps: readonly InspectorStep[];
  readonly taskId?: string;
  readonly taskWork?: InspectorTaskWork;
} {
  switch (scenario) {
    case 'task-simple':
      return { ...taskSimple(), steps: taskSteps, taskId: TASK };
    case 'task-rework':
      return { ...taskRework(), steps: taskSteps, taskId: TASK };
    case 'task-completed':
      return { ...taskCompleted(), steps: taskSteps, taskId: TASK };
    case 'task-stopping':
      return { ...taskRework('stopping'), steps: taskSteps, taskId: TASK };
    case 'task-return-requested':
      return { ...taskRework('return-requested'), steps: taskSteps, taskId: TASK };
    case 'spec-waiting': {
      const { projection, history } = specWaiting();

      // The Overview's Task progress of the same Specification: 7 of 12 still open.
      return {
        projection,
        history,
        steps: outlineSteps(projection.outline),
        taskWork: { progress: { completed: 5, total: 12 }, running: 1, started: 2 },
      };
    }

    case 'spec-confirm': {
      const { projection, history } = specConfirm();

      return { projection, history, steps: outlineSteps(projection.outline) };
    }
  }
}

function Fixture({
  scenario,
  locale = 'en',
  stale = false,
}: {
  readonly scenario: Scenario;
  readonly locale?: 'en' | 'pl';
  readonly stale?: boolean;
}) {
  const services = useMemo(
    () =>
      createSpecFlowAppServices({
        workflowExecutionApi: {
          returnTo: () => new Promise<never>(() => undefined),
        } as unknown as WorkflowExecutionApi,
      }),
    [],
  );
  const client = useMemo(() => createSpecFlowQueryClient(), []);
  const { taskId, ...data } = read(scenario);

  return (
    <QueryClientProvider client={client}>
      <TestServicesRouterContext services={services}>
        <StoryLocalization locale={locale}>
          {/* The Secondary column's width on a wide screen. */}
          <div className="w-full max-w-[25rem] p-4">
            <WorkflowInspector
              subject={{ specId: SPEC, ...(taskId ? { taskId } : {}) }}
              {...data}
              historyFailed={false}
              stale={stale}
              onOpenHistory={fn()}
              onOpenFeedback={fn()}
            />
          </div>
        </StoryLocalization>
      </TestServicesRouterContext>
    </QueryClientProvider>
  );
}

/**
 * The Workflow panel's stepper (workflow-execution.md "Workflow inspector"): done and future steps
 * by name, the step the run is at with what explains the situation, Return through today's dialog,
 * Execution history and Technical details on demand. The composed panel (header, Back, the
 * Secondary) is in "Specification NOW" › Workflow inspector and the Task screen's Workflow story.
 */
const meta = {
  title: 'SpecFlow/Workflow/Workflow inspector',
  component: Fixture,
  parameters: { layout: 'fullscreen' },
  args: { scenario: 'task-simple' },
} satisfies Meta<typeof Fixture>;

export default meta;
type Story = StoryObj<typeof meta>;

const card = (canvasElement: HTMLElement) =>
  canvasElement.querySelector<HTMLElement>('[aria-current="step"]')!;

/** Implementation, the first attempt: Design done, Review still to come. */
export const TaskSimple: Story = {
  tags: ['contract'],
  play: async ({ canvasElement }) => {
    const current = within(card(canvasElement));
    await expect(current.getByText('Implementation')).toBeVisible();
    await expect(current.getByRole('button', { name: 'Return to Design…' })).toBeEnabled();
    // Steps the run is not at show their name; their details open on demand.
    const canvas = within(canvasElement);
    await expect(canvas.queryByText('Design approved')).toBeNull();
    await userEvent.click(canvas.getByRole('button', { name: 'Design' }));
    await expect(canvas.getByText('Design approved')).toBeVisible();
  },
};

/**
 * Technical details open: the workflow's identifier, version and its revision shortened to 8
 * characters, the copy action copying all of it. Steps and their results are the stepper's only.
 */
export const TechnicalDetails: Story = {
  tags: ['contract'],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole('button', { name: 'Technical details' }));
    const details = within(canvasElement.querySelector<HTMLElement>('[data-technical-details]')!);
    await expect(details.getByText('5c924f70')).toBeVisible();
    await expect(details.getByRole('button', { name: 'Copy revision' })).toBeVisible();
    await expect(details.queryByText('Implementation')).toBeNull();
  },
};

export const TechnicalDetailsPolish: Story = {
  tags: ['capture'],
  args: { locale: 'pl' },
  play: async ({ canvasElement }) => {
    await userEvent.click(
      within(canvasElement).getByRole('button', { name: 'Szczegóły techniczne' }),
    );
  },
};

/**
 * A completed run, Review opened: its attempts, then its possible outcomes (collapsed, as on the
 * current step), so the result it did not take ("Changes requested → Implementation") stays known.
 */
export const DoneStepOutcomes: Story = {
  tags: ['contract'],
  args: { scenario: 'task-completed' },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole('button', { name: 'Review' }));
    const review = canvasElement.querySelector<HTMLElement>('[data-possible-outcomes]')!;
    await userEvent.click(within(review).getByRole('button', { name: 'Possible outcomes' }));
    await expect(review).toHaveTextContent('Changes requested → Implementation');
  },
};

/** Review requested changes: attempt 2, the reason with its feedback, the earlier attempt. */
export const TaskRework: Story = {
  tags: ['contract'],
  args: { scenario: 'task-rework' },
  play: async ({ canvasElement }) => {
    const current = within(card(canvasElement));
    await expect(current.getByText('Attempt 2')).toBeVisible();
    await expect(current.getByText('Changes requested')).toBeVisible();
    await expect(current.getByRole('button', { name: 'View feedback' })).toBeVisible();
    await userEvent.click(current.getByRole('button', { name: /Earlier attempts/ }));
    await expect(current.getByText('Ready for review')).toBeVisible();
    await expect(
      within(canvasElement).getByText('Changes requested in previous attempt'),
    ).toBeVisible();
  },
};

export const TaskReworkPolish: Story = {
  tags: ['capture'],
  args: { scenario: 'task-rework', locale: 'pl' },
};

/** Return opens today's dialog: the reason is optional unless the target needs one. */
export const ReturnDialog: Story = {
  tags: ['contract'],
  args: { scenario: 'spec-waiting' },
  play: async ({ canvasElement }) => {
    await userEvent.click(
      within(card(canvasElement)).getByRole('button', { name: 'Return to an earlier step…' }),
    );
    await expect(
      await within(canvasElement.ownerDocument.body).findByRole('dialog', {
        name: 'Return to an earlier step',
      }),
    ).toBeVisible();
  },
};

/**
 * Waiting for tasks: the Overview's own Task progress ("5 of 12 tasks done", the same bar) and when
 * it goes on; Return to one of two earlier steps.
 */
export const SpecificationWaiting: Story = {
  tags: ['contract'],
  args: { scenario: 'spec-waiting' },
  play: async ({ canvasElement }) => {
    const current = within(card(canvasElement));
    await expect(current.getByText('5 of 12 tasks done')).toBeVisible();
    await expect(
      current.getByText('Continues when all tasks are done or cancelled.'),
    ).toBeVisible();
  },
};

export const SpecificationWaitingPolish: Story = {
  tags: ['capture'],
  args: { scenario: 'spec-waiting', locale: 'pl' },
};

/** The agent's result waits for confirmation: what it proposes; Confirm and Reject stay in Now. */
export const SpecificationConfirm: Story = {
  tags: ['contract'],
  args: { scenario: 'spec-confirm' },
  play: async ({ canvasElement }) => {
    const current = within(card(canvasElement));
    await expect(current.getByText('Result waits for your confirmation')).toBeVisible();
    await expect(current.getByText('Confirm or reject it in Now.')).toBeVisible();
    // A return to the step the result waits on starts it again.
    await expect(current.getByRole('button', { name: 'Start Breakdown again…' })).toBeVisible();
  },
};

/** Return held: visible, disabled, with the reason (here the agent is stopping). */
export const ReturnHeldStopping: Story = {
  tags: ['contract'],
  args: { scenario: 'task-stopping' },
  play: async ({ canvasElement }) => {
    const back = within(card(canvasElement)).getByRole('button', { name: 'Return to Design…' });
    await expect(back).toBeDisabled();
    await expect(back).toHaveAccessibleDescription(
      'Not available now: waits until the agent has stopped.',
    );
  },
};

export const ReturnHeldRequested: Story = {
  args: { scenario: 'task-return-requested' },
};

export const ReturnHeldStale: Story = {
  args: { scenario: 'task-rework', stale: true },
};
