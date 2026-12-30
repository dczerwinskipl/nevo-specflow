// @vitest-environment jsdom
import { QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createSpecFlowQueryClient } from '../../../app/queryClient';
import { LocalizationProvider, createSpecFlowI18n } from '../../../i18n';
import { createSpecFlowAppServices } from '../../../services';
import { TestServicesRouterContext } from '../../../../test-support/app/TestServicesRouterContext';
import { stubLayoutApis } from '../../../../test-support/app/stubLayoutApis';
import { closings } from '../../git/next-action/closing.stories-support';
import { checkoutGitKey } from '../../git/read-model';
import { specificationKeys } from '../../specs/read-model';
import { fakeTaskAuthoringApi } from '../authoring/authoring.test-support';
import { whileClosing } from '../read-model';
import {
  HOLD_REASON,
  SPEC,
  TASK,
  taskResourceFor,
  taskWorkflowProjection,
  type TaskWorkflowScenario,
} from './projections.stories-support';
import { TaskNow, type TaskNowProps } from './TaskNow';

afterEach(cleanup);

const never = () => new Promise<never>(() => undefined);

function renderTaskNow(
  scenario: TaskWorkflowScenario,
  props: Partial<Pick<TaskNowProps, 'primary' | 'onOpenDocument' | 'onOpenWorkflow'>> = {},
  client = createSpecFlowQueryClient(),
) {
  stubLayoutApis();
  const services = createSpecFlowAppServices({
    taskAuthoringApi: fakeTaskAuthoringApi(),
    workflowExecutionApi: {
      start: vi.fn(never),
      finish: vi.fn(never),
      returnTo: vi.fn(never),
      reevaluateWait: vi.fn(never),
      abandon: vi.fn(never),
      checkAgentExecution: vi.fn(never),
      startAgentExecution: vi.fn(never),
      stopAgentExecution: vi.fn(never),
      taskChange: vi.fn(never),
      answerTaskChange: vi.fn(never),
      findings: vi.fn(never),
      decideFinding: vi.fn(never),
      answerFinding: vi.fn(never),
      retryAttemptCommit: vi.fn(never),
      confirmResult: vi.fn(never),
      takeOverAgentExecution: vi.fn(never),
      checkAgentInterrupt: vi.fn(never),
      interruptAgentExecution: vi.fn(never),
      checkHeldSuspensionSecure: vi.fn(never),
      listSecuredWork: vi.fn(() => Promise.resolve({ items: [] })),
      restoreSecuredWork: vi.fn(never),
      dropSecuredWork: vi.fn(never),
      history: vi.fn(never),
      rejectResult: vi.fn(never),
      withdrawAnswer: vi.fn(never),
      closePreview: vi.fn(never),
      closeOccupancy: vi.fn(never),
      close: vi.fn(never),
      worktreeClosePreview: vi.fn(never),
      closeWorktree: vi.fn(never),
      pendingClose: vi.fn(never),
      closeOperation: vi.fn(never),
      resumeClose: vi.fn(never),
      cancelClose: vi.fn(never),
    },
  });
  const ui = (projection = taskWorkflowProjection(scenario)): ReactNode => (
    <TaskNow
      specId={SPEC}
      taskId={TASK}
      typeTitle="UI"
      resource={taskResourceFor(scenario)}
      projection={projection}
      onOpenDocument={props.onOpenDocument ?? vi.fn()}
      {...(props.primary ? { primary: props.primary } : {})}
      {...(props.onOpenWorkflow ? { onOpenWorkflow: props.onOpenWorkflow } : {})}
    />
  );

  const page = (projection?: TaskNowProps['projection']) => (
    <QueryClientProvider client={client}>
      <TestServicesRouterContext services={services}>
        <LocalizationProvider instance={createSpecFlowI18n('en')}>
          {ui(projection)}
        </LocalizationProvider>
      </TestServicesRouterContext>
    </QueryClientProvider>
  );
  const view = render(page());

  return {
    ...view,
    show: (projection: TaskNowProps['projection']) => view.rerender(page(projection)),
  };
}

/** The compact Task NOW is named by its step (owner, 2026-12-11). */
const now = (step: string) => screen.getByRole('region', { name: step });

describe('the Task Now block', () => {
  it.each(['first-start', 'ready-agent', 'rework'] as const)(
    'can only be read while its Specification is being closed: %s',
    (scenario) => {
      const client = createSpecFlowQueryClient();
      client.setQueryData(specificationKeys.detail(SPEC), {
        sessions: [],
        closing: closings['ci-running'](),
      });
      renderTaskNow(scenario, {}, client).show(whileClosing(taskWorkflowProjection(scenario)));

      expect(screen.getByText('Closing the specification')).toBeTruthy();
      expect(screen.queryAllByRole('button').map((one) => one.textContent)).toEqual([]);
    },
  );

  it('names the step in its heading, never "Then" or an empty "Done when"', () => {
    renderTaskNow('rework');

    expect(now('Implementation').querySelector('[data-now-done-when]')).toBeNull();
    expect(within(now('Implementation')).queryByText(/Done (with .+ )?when/)).toBeNull();
    expect(now('Implementation').textContent).not.toContain('Then:');
  });

  it('keeps the unmet gate and its fix first, without the step goal', () => {
    const onOpenDocument = vi.fn();
    renderTaskNow('implement-gate', { onOpenDocument });
    const block = now('Implement');

    expect(block.querySelector('[data-now-goal]')).toBeNull();
    // An open item, not a warning: the step is being worked on.
    const gates = within(block).getByRole('list', { name: 'Done when' });
    expect(gates.textContent).toBe('task.md has a Verification section · not yet (not met)');
    expect(gates.querySelector('.text-status-attention')).toBeNull();
    expect(
      within(block).getByText('Add the Verification section to task.md to finish.'),
    ).toBeTruthy();

    const actions = block.querySelector<HTMLElement>('[data-slot="workflow-actions"]')!;
    expect(
      within(actions)
        .getAllByRole('button')
        .map((button) => button.textContent),
    ).toEqual(['Open task.md', 'Finish step']);
    fireEvent.click(within(actions).getByRole('button', { name: 'Open task.md' }));
    expect(onOpenDocument).toHaveBeenCalledWith('task');
  });

  it('keeps the step id, the workflow revision, a first attempt and Return in the Workflow inspector', () => {
    const onOpenWorkflow = vi.fn();
    renderTaskNow('implement-gate', { onOpenWorkflow });

    const text = now('Implement').textContent ?? '';
    // Who works on it and since when, in the state line beside the actions.
    expect(now('Implement').querySelector('[data-now-state-line]')?.textContent).toMatch(
      /^dominik is working on it · started /,
    );
    for (const token of ['implement', 'Standard Task', 'rev 1', 'Attempt 1', 'Return']) {
      expect(text).not.toContain(token);
    }

    // Return moved to the inspector (spec §5.3): nothing is left for a ⋯ menu here.
    expect(
      within(now('Implement')).queryByRole('button', { name: 'Workflow operations' }),
    ).toBeNull();
    fireEvent.click(within(now('Implement')).getByRole('button', { name: 'Workflow' }));
    expect(onOpenWorkflow).toHaveBeenCalledTimes(1);
  });

  it('shows the last hand-off and no attempt number by default', () => {
    renderTaskNow('rework');

    const handoff = now('Implementation').querySelector<HTMLElement>('[data-now-handoff]')!;
    expect(within(handoff).getByRole('heading', { name: 'Last hand-off' })).toBeTruthy();
    expect(
      Array.from(handoff.querySelectorAll('[data-now-handoff-lines] > span')).map(
        (line) => line.textContent,
      )[0],
    ).toBe('Review');
    expect(now('Implementation').textContent).not.toContain('Attempt 2');
  });

  it('says what finishes a step an agent runs, per result, and leaves Restart to the inspector', () => {
    renderTaskNow('review-agent');
    const block = now('Review');

    // No Finish step for the viewer, yet the step's results are read: only Approved needs a gate.
    expect(within(block).queryByRole('button', { name: 'Finish step' })).toBeNull();
    expect(within(block).getByRole('list', { name: 'Done with Approved when' }).textContent).toBe(
      'task.md has a Review notes section · not yet (not met) Open task.md',
    );
    expect(block.textContent).not.toContain('Then:');
    // Restart (Return to the step itself) is the inspector's, not a ⋯ item.
    expect(within(block).queryByRole('button', { name: 'Workflow operations' })).toBeNull();
  });

  it('reads the checkout again as soon as an agent let go of it', () => {
    const client = createSpecFlowQueryClient();
    const again = vi.spyOn(client, 'invalidateQueries');
    const free = taskWorkflowProjection('rework');
    const { show } = renderTaskNow('rework', {}, client);
    show({ ...free, checkoutHold: { kind: 'agent-working', redacted: true } });
    again.mockClear();
    show(free);

    expect(again).toHaveBeenCalledWith({ queryKey: checkoutGitKey(SPEC) });
  });

  it('on hold leads with the hold and its reason, the position secondary, Resume the one action', () => {
    const onPress = vi.fn();
    renderTaskNow('on-hold', { primary: { label: 'Resume', busy: false, onPress } });
    const block = now('Design');

    const lines = [...block.querySelectorAll('[aria-live="polite"] > p')].map(
      (line) => line.textContent,
    );
    expect(lines).toEqual(['On hold', HOLD_REASON, 'Not started']);
    expect(block.querySelector('[data-now-goal]')).toBeNull();
    const actions = block.querySelector<HTMLElement>('[data-slot="workflow-actions"]')!;
    expect(
      within(actions)
        .getAllByRole('button')
        .map((button) => button.textContent),
    ).toEqual(['Resume']);
  });
});
