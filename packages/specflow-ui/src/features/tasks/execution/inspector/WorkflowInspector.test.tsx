// @vitest-environment jsdom
import { QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { WorkflowActionProjection, WorkflowHistory } from '@nevo/specflow-contracts/workflow';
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
  dominik,
  specificationWorkflowProjection,
  taskWorkflowProjection,
} from '../projections.stories-support';
import { WorkflowInspector, type WorkflowInspectorProps } from './WorkflowInspector';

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

const section = (name: string) => screen.getByRole('region', { name });

const specHistory: WorkflowHistory = {
  subject: { kind: 'specification', specId: SPEC },
  items: [
    {
      kind: 'attempt',
      sequence: 1,
      step: 'breakdown',
      stepTitle: 'Breakdown',
      attempt: 1,
      startedAt: '2026-11-12T10:00:00Z',
      actor: dominik,
    },
  ],
};

describe('the Workflow inspector', () => {
  it("reads the waiting Specification's run and sends Return through today's dialog", async () => {
    const projection: WorkflowActionProjection = {
      ...specificationWorkflowProjection('waiting'),
      outline: {
        stepCount: 3,
        steps: [
          { step: 'breakdown', title: 'Breakdown', kind: 'work', position: 1 },
          { step: 'wait-for-tasks', title: 'Waiting for tasks', kind: 'wait', position: 2 },
          { step: 'acceptance', title: 'Acceptance', kind: 'work', position: 3 },
        ],
        current: { step: 'wait-for-tasks', title: 'Waiting for tasks', position: 2 },
        next: { step: 'acceptance', title: 'Acceptance', position: 3 },
      },
    };
    const { returnTo } = renderInspector({
      projection,
      steps: [
        { id: 'breakdown', title: 'Breakdown', kind: 'work' },
        { id: 'wait-for-tasks', title: 'Waiting for tasks', kind: 'wait' },
        { id: 'acceptance', title: 'Acceptance', kind: 'work' },
      ],
      history: specHistory,
      historyFailed: false,
      stale: false,
    });

    expect(section('Where it is now').textContent).toContain('Step 2 of 3 · Task execution');
    const next = section('Can go next');
    expect(next.textContent).toContain('goes to Acceptance');
    expect(next.textContent).toContain('4 tasks still open');
    expect(next.textContent).toContain('back to Breakdown');
    expect(section('Path so far').textContent).toContain('Breakdown');
    expect(
      within(section('All steps')).getByText('Waiting for tasks').getAttribute('aria-current'),
    ).toBe('step');

    fireEvent.click(within(next).getByRole('button', { name: 'Return…' }));
    const dialog = screen.getByRole('dialog', { name: 'Return to an earlier step' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Return to Breakdown' }));
    await waitFor(() =>
      expect(returnTo).toHaveBeenCalledWith({ specId: SPEC }, { step: 'breakdown' }),
    );
  });

  it("lists a Task definition's results and says why Return waits", () => {
    renderInspector({
      taskId: TASK,
      projection: taskWorkflowProjection('implement-gate'),
      steps: [
        {
          id: 'implement',
          title: 'Implement',
          transitions: [{ label: 'Ready for review', to: { kind: 'step', title: 'Review' } }],
        },
        {
          id: 'review',
          title: 'Review',
          transitions: [{ label: 'Approved', to: { kind: 'end' } }],
        },
      ],
      history: undefined,
      historyFailed: true,
      stale: true,
    });

    const next = section('Can go next');
    expect(next.textContent).toContain(
      'Ready for review · when the step finishes with this result',
    );
    const back = within(next).getByRole('button', { name: 'Return…' });
    expect(back).toHaveProperty('disabled', true);
    expect(document.getElementById(back.getAttribute('aria-describedby') ?? '')?.textContent).toBe(
      'Waits until the page can be read again.',
    );
    expect(section('Path so far').textContent).toContain('could not be read');
    expect(section('All steps').textContent).toContain('Approved → ends the workflow');
  });

  it('names a return to the step the run is at as starting it again', () => {
    renderInspector({
      taskId: TASK,
      projection: taskWorkflowProjection('review-agent'),
      steps: undefined,
      history: undefined,
      historyFailed: false,
      stale: false,
    });

    const next = section('Can go next');
    expect(next.textContent).toContain('starts Review again');
    expect(next.textContent).not.toContain('back to Review');
    expect(next.textContent).not.toContain('earlier step');
  });
});
