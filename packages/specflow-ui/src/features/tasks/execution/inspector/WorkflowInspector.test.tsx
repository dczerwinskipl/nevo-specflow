// @vitest-environment jsdom
import { QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { WorkflowActionProjection } from '@nevo/specflow-contracts/workflow';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createSpecFlowQueryClient } from '../../../../app/queryClient';
import { LocalizationProvider, createSpecFlowI18n } from '../../../../i18n';
import { createSpecFlowAppServices } from '../../../../services';
import { TestServicesRouterContext } from '../../../../../test-support/app/TestServicesRouterContext';
import { stubLayoutApis } from '../../../../../test-support/app/stubLayoutApis';
import { fakeTaskAuthoringApi } from '../../authoring/authoring.test-support';
import type { WorkflowExecutionApi } from '../api';
import {
  SPEC,
  TASK,
  specificationWorkflowProjection,
  taskWorkflowProjection,
} from '../projections.stories-support';
import { WorkflowInspector, type WorkflowInspectorProps } from './WorkflowInspector';
import { taskCompleted, taskSteps } from './WorkflowInspector.stories-support';

afterEach(cleanup);

const never = () => new Promise<never>(() => undefined);

function renderInspector(props: Omit<WorkflowInspectorProps, 'subject'> & { taskId?: string }) {
  stubLayoutApis();
  const returnTo = vi.fn(never);
  const services = createSpecFlowAppServices({
    taskAuthoringApi: fakeTaskAuthoringApi(),
    workflowExecutionApi: { returnTo } as unknown as WorkflowExecutionApi,
  });
  const { taskId, ...rest } = props;
  render(
    <QueryClientProvider client={createSpecFlowQueryClient()}>
      <TestServicesRouterContext services={services}>
        <LocalizationProvider instance={createSpecFlowI18n('en')}>
          <WorkflowInspector subject={{ specId: SPEC, ...(taskId ? { taskId } : {}) }} {...rest} />
        </LocalizationProvider>
      </TestServicesRouterContext>
    </QueryClientProvider>,
  );

  return { returnTo };
}

const steps = () => screen.getByRole('list', { name: 'Steps' });
const current = () =>
  within(steps())
    .getAllByRole('listitem')
    .find((item) => item.getAttribute('aria-current') === 'step')!;

describe('the Workflow inspector', () => {
  it("shows the waiting Specification's Tasks and sends Return through today's dialog", async () => {
    const projection: WorkflowActionProjection = {
      ...specificationWorkflowProjection('waiting'),
      outline: {
        stepCount: 3,
        steps: [
          { step: 'breakdown', title: 'Breakdown', kind: 'work', position: 1 },
          { step: 'wait-for-tasks', title: 'Waiting for tasks', kind: 'wait', position: 2 },
          { step: 'close', title: 'Close', kind: 'work', position: 3 },
        ],
      },
    };
    const onOpenHistory = vi.fn();
    const { returnTo } = renderInspector({
      projection,
      steps: [
        { id: 'breakdown', title: 'Breakdown', kind: 'work' },
        { id: 'wait-for-tasks', title: 'Waiting for tasks', kind: 'wait' },
        { id: 'close', title: 'Close', kind: 'work' },
      ],
      history: undefined,
      historyFailed: false,
      stale: false,
      onOpenHistory,
    });

    // Without the workspace's Task progress: the Tasks that keep the wait open.
    expect(current().textContent).toContain('4 tasks still open');
    expect(current().textContent).toContain('Continues when all tasks are done or cancelled.');
    fireEvent.click(screen.getByRole('button', { name: 'Execution history' }));
    expect(onOpenHistory).toHaveBeenCalled();

    fireEvent.click(within(current()).getByRole('button', { name: 'Return to Breakdown…' }));
    const dialog = screen.getByRole('dialog', { name: 'Return to an earlier step' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Return to step' }));
    await waitFor(() =>
      expect(returnTo).toHaveBeenCalledWith({ specId: SPEC }, { step: 'breakdown' }),
    );
  });

  it('says why a rework came back, keeps the definition on demand and says why Return waits', async () => {
    const onOpenFeedback = vi.fn();
    renderInspector({
      taskId: TASK,
      projection: taskWorkflowProjection('rework'),
      steps: [
        { id: 'design', title: 'Design' },
        { id: 'implement', title: 'Implementation' },
        {
          id: 'review',
          title: 'Review',
          transitions: [{ label: 'Approved', to: { kind: 'end' } }],
        },
      ],
      history: undefined,
      historyFailed: true,
      stale: true,
      onOpenFeedback,
    });

    const card = current();
    expect(card.textContent).toContain('Attempt 2');
    expect(card.textContent).toContain('Changes requested');
    fireEvent.click(within(card).getByRole('button', { name: 'View feedback' }));
    expect(onOpenFeedback).toHaveBeenCalledWith({ step: 'review', attempt: 1 });
    const back = within(card).getByRole('button', { name: 'Return to Design…' });
    expect(back).toHaveProperty('disabled', true);
    expect(document.getElementById(back.getAttribute('aria-describedby') ?? '')?.textContent).toBe(
      'Not available now: waits until the page can be read again.',
    );
    expect(screen.getByText('The attempts could not be read.')).toBeTruthy();

    // A step still to come shows its name; its results only once opened.
    expect(within(steps()).queryByText('Approved')).toBeNull();
    fireEvent.click(within(steps()).getByRole('button', { name: 'Review' }));
    expect(within(steps()).getByText('Approved')).toBeTruthy();
    // Technical details: identifier, version and the revision shortened, copied in full; the steps
    // and their results stay the stepper's.
    fireEvent.click(screen.getByRole('button', { name: 'Technical details' }));
    const details = document.querySelector<HTMLElement>('[data-technical-details]')!;
    expect(within(details).getByText('build')).toBeTruthy();
    expect(within(details).getByText('rev-buil')).toBeTruthy();
    expect(within(details).queryByText('rev-build-4')).toBeNull();
    expect(within(details).queryByText('Approved')).toBeNull();
    const writeText = vi.fn(() => Promise.resolve());
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
    fireEvent.click(within(details).getByRole('button', { name: 'Copy revision' }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith('rev-build-4'));
    vi.unstubAllGlobals();
  });

  it("keeps a done step's possible outcomes after its attempts, collapsed", () => {
    renderInspector({
      ...taskCompleted(),
      steps: taskSteps,
      taskId: TASK,
      historyFailed: false,
      stale: false,
    });

    // Collapsed: only the step names.
    expect(screen.queryByText('Possible outcomes')).toBeNull();
    const review = within(steps())
      .getAllByRole('listitem')
      .find(
        (item) =>
          item.getAttribute('data-step-state') === 'done' && item.textContent?.startsWith('Review'),
      )!;
    fireEvent.click(within(review).getByRole('button', { name: 'Review' }));
    const outcomes = review.querySelector<HTMLElement>('[data-possible-outcomes]')!;
    expect(review.querySelector('[data-attempts]')).toBeTruthy();
    expect(outcomes.querySelector('[data-step-results]')).toBeNull();
    fireEvent.click(within(outcomes).getByRole('button', { name: 'Possible outcomes' }));
    expect(outcomes.querySelector('[data-step-results]')?.textContent).toContain(
      'Changes requested → Implementation',
    );
  });

  it("lists the current step's possible outcomes on demand, only when the read names them", () => {
    const props = {
      taskId: TASK,
      projection: taskWorkflowProjection('rework'),
      history: undefined,
      historyFailed: false,
      stale: false,
    };
    renderInspector({
      ...props,
      steps: [
        { id: 'design', title: 'Design' },
        {
          id: 'implement',
          title: 'Implementation',
          transitions: [
            {
              label: 'Ready for review',
              to: { kind: 'step', id: 'review', title: 'Review' },
            },
          ],
        },
        { id: 'review', title: 'Review' },
      ],
    });

    // Collapsed by default: the card keeps its height.
    const toggle = within(current()).getByRole('button', { name: 'Possible outcomes' });
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(within(current()).queryByText('Ready for review')).toBeNull();
    fireEvent.click(toggle);
    expect(current().querySelector('[data-step-results]')?.textContent).toBe(
      'Ready for review → Review',
    );

    // The read does not say where the results lead: no disclosure at all.
    cleanup();
    renderInspector({
      ...props,
      steps: [
        { id: 'design', title: 'Design' },
        { id: 'implement', title: 'Implementation' },
        { id: 'review', title: 'Review' },
      ],
    });
    expect(within(current()).queryByRole('button', { name: 'Possible outcomes' })).toBeNull();
  });

  it('names a return to the step the run is at as starting it again', () => {
    renderInspector({
      taskId: TASK,
      projection: {
        ...taskWorkflowProjection('review-agent'),
        actions: {
          return: { targets: [{ step: 'review', title: 'Review', feedback: 'optional' }] },
        },
      },
      steps: undefined,
      history: undefined,
      historyFailed: false,
      stale: false,
    });

    expect(within(current()).getByRole('button', { name: 'Start Review again…' })).toBeTruthy();
    expect(screen.getByText('The steps of this workflow could not be read.')).toBeTruthy();
  });

  it("reads the wait as the Overview's Task progress when it has it", () => {
    // The projection counts the cancelled Task as closed over all 7; the Overview counts 1 of 6.
    renderInspector({
      projection: specificationWorkflowProjection('waiting'),
      steps: undefined,
      history: undefined,
      historyFailed: false,
      stale: false,
      taskWork: { progress: { completed: 1, total: 6, cancelled: 1 }, running: 1, started: 1 },
    });

    expect(current().textContent).toContain('1 of 6 tasks done');
    expect(current().textContent).not.toContain('still open');
    expect(within(current()).getByRole('img', { name: '1 of 6 tasks done' })).toBeTruthy();
  });

  it('shows no Task bar on the wait step when every Task was cancelled', () => {
    renderInspector({
      projection: specificationWorkflowProjection('waiting'),
      steps: undefined,
      history: undefined,
      historyFailed: false,
      stale: false,
      taskWork: { progress: { completed: 0, total: 0, cancelled: 2 }, running: 0, started: 0 },
    });

    expect(current().textContent).not.toContain('0 of 0');
    expect(current().querySelector('[data-progress-representation]')).toBeNull();
  });
});
