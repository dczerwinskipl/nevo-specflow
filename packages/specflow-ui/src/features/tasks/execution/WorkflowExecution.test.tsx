// @vitest-environment jsdom
import { QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useEffect, useState, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type {
  DocumentGateStatus,
  WorkflowActionProjection,
} from '@nevo/specflow-contracts/workflow';
import { createSpecFlowQueryClient } from '../../../app/queryClient';
import { LocalizationProvider, createSpecFlowI18n } from '../../../i18n';
import { createSpecFlowAppServices } from '../../../services';
import { fakeBranchRemoteApi } from '../../git/remote/remote.stories-support';
import { TestServicesRouterContext } from '../../../../test-support/app/TestServicesRouterContext';
import { stubLayoutApis } from '../../../../test-support/app/stubLayoutApis';
import { ApiError } from '../../../api';
import { fakeTaskAuthoringApi, refusal } from '../authoring/authoring.test-support';
import { useTaskActions } from '../authoring/useTaskAuthoring';
import type { WorkflowExecutionApi } from './api';
import {
  SPEC,
  TASK,
  BREAKDOWN_DRAFTS,
  breakdownWithDraftsGate,
  lastDraftFails,
  testPlanDraftsGate,
  closeBlockers,
  dominik,
  specificationWorkflowProjection,
  taskWorkflowProjection,
  withExits,
} from './projections.stories-support';
import { AbandonSpecificationDialog } from './specification/AbandonSpecificationDialog';
import { CloseSpecificationDialog } from './specification/CloseSpecificationDialog';
import { draftsGateFix } from './presentation';
import { WorkflowNow } from './WorkflowNow';
import { WorkflowRefusalAlert } from './WorkflowRefusalAlert';

afterEach(cleanup);

const never = () => new Promise<never>(() => undefined);
const planned = {
  operationId: 'op-1',
  merge: {
    status: 'integrates' as const,
    sourceBranch: 'nevo-1/sso',
    targetBranch: 'release/2026.11',
    commitsAhead: 2,
  },
};

function fakeExecutionApi(overrides: Partial<WorkflowExecutionApi> = {}) {
  return {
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
    closeOccupancy: vi.fn(() => Promise.resolve({ blockers: [] })),
    close: vi.fn(never),
    worktreeClosePreview: vi.fn(never),
    closeWorktree: vi.fn(never),
    pendingClose: vi.fn(never),
    closeOperation: vi.fn(never),
    resumeClose: vi.fn(never),
    cancelClose: vi.fn(never),
    ...overrides,
  } satisfies WorkflowExecutionApi;
}

/** The names of the rows in the Close dialog, in their order. */
const closeRows = (dialog: HTMLElement) =>
  [...dialog.querySelectorAll('[data-dialog-row]')].map(
    (row) => row.querySelector('[id]')?.textContent,
  );

function renderWith(
  ui: ReactNode,
  options: {
    readonly execution?: WorkflowExecutionApi;
    readonly taskActions?: () => Promise<WorkflowActionProjection>;
  } = {},
) {
  stubLayoutApis();
  const services = createSpecFlowAppServices({
    taskAuthoringApi: fakeTaskAuthoringApi(
      options.taskActions ? { taskActions: vi.fn(options.taskActions) } : {},
    ),
    workflowExecutionApi: options.execution ?? fakeExecutionApi(),
    branchRemoteApi: fakeBranchRemoteApi(undefined),
  });

  return render(
    <QueryClientProvider client={createSpecFlowQueryClient()}>
      <TestServicesRouterContext services={services}>
        <LocalizationProvider instance={createSpecFlowI18n('en')}>{ui}</LocalizationProvider>
      </TestServicesRouterContext>
    </QueryClientProvider>,
  );
}

it.each([
  ['keeps retry available after an unknown outcome', new Error('publication interrupted'), true],
  ['drops retry after a stale attempt refusal', refusal('WORKFLOW_ATTEMPT_MISMATCH'), false],
])('%s', async (_scenario, error, canRetry) => {
  const waitAttempt = { step: 'wait-for-tasks', attempt: 3 };
  const reevaluateWait = vi
    .fn(() => Promise.resolve({ ...waitAttempt, status: 'already-settled' as const }))
    .mockRejectedValueOnce(error);
  const projection: WorkflowActionProjection = {
    ...specificationWorkflowProjection('waiting'),
    attention: {
      subject: { kind: 'specification', specId: SPEC },
      actor: 'owner',
      reason: 'wait-ready-to-settle',
      action: 'reevaluate-wait',
      message: 'All tasks are closed.',
      waitAttempt,
    },
  };
  function Harness() {
    const [published, setPublished] = useState(false);

    return (
      <>
        <button type="button" onClick={() => setPublished(true)}>
          Reload workflow
        </button>
        <WorkflowNow
          subject={{ specId: SPEC }}
          projection={
            published
              ? {
                  ...specificationWorkflowProjection('waiting'),
                  position: { kind: 'terminal', outcome: 'completed' },
                }
              : projection
          }
          headingId="now"
          links={{}}
          artifactOptions={[]}
          specification={{ specId: SPEC }}
          primaryAction={published ? <button type="button">Continue workflow</button> : undefined}
        />
      </>
    );
  }

  renderWith(<Harness />, { execution: fakeExecutionApi({ reevaluateWait }) });

  expect(screen.queryByText(/continues by itself/i)).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'End wait' }));
  await waitFor(() => expect(reevaluateWait).toHaveBeenCalledWith(SPEC, waitAttempt));
  fireEvent.click(screen.getByRole('button', { name: 'Reload workflow' }));
  await screen.findByRole('alert');
  const continueAction = screen.getByRole('button', { name: 'Continue workflow' });
  expect(continueAction.hasAttribute('disabled')).toBe(false);
  expect(screen.queryByRole('button', { name: 'End wait' })).toBeNull();

  if (canRetry) {
    const retryAction = screen.getByRole('button', { name: 'Retry ending wait' });
    const buttons = screen.getAllByRole('button');
    expect(buttons.indexOf(continueAction)).toBeLessThan(buttons.indexOf(retryAction));
    fireEvent.click(retryAction);
    await waitFor(() => expect(reevaluateWait).toHaveBeenNthCalledWith(2, SPEC, waitAttempt));
    await waitFor(() => {
      expect(screen.queryByRole('button', { name: 'Retry ending wait' })).toBeNull();
    });
  } else {
    expect(screen.queryByRole('button', { name: 'Retry ending wait' })).toBeNull();
  }
});

/** The Task's Now block over its projection query (a command refreshes it). */
function TaskNowHarness() {
  const projection = useTaskActions(SPEC, TASK).data;

  return projection ? (
    <WorkflowNow
      subject={{ specId: SPEC, taskId: TASK }}
      projection={projection}
      headingId="now"
      links={{}}
      firstStart={{ taskId: TASK, typeTitle: 'UI' }}
      artifactOptions={[]}
    />
  ) : null;
}

/** A review that produces Tasks and owns two earlier drafts (t-09 depends on t-08). */
function producingProjection(): WorkflowActionProjection {
  const review = taskWorkflowProjection('review');

  return {
    ...review,
    position:
      review.position.kind === 'active'
        ? { ...review.position, step: { ...review.position.step, produces: 'tasks' } }
        : review.position,
    actions: {
      finish: {
        ...review.actions.finish!,
        drafts: [
          { id: 't-08', title: 'Audit log', type: 'backend' },
          { id: 't-09', title: 'Sign-out', type: 'ui', dependsOn: ['t-08'] },
        ],
      },
    },
  };
}

/** Another result of Acceptance that is available, so Finish step is the main action. */
const backToBreakdown = {
  id: 'rework',
  label: 'Back to breakdown',
  target: { kind: 'step' as const, step: 'breakdown' },
  targetTitle: 'Breakdown',
  feedback: 'optional' as const,
};

/** Acceptance while Tasks are open, with a result that does not complete the Specification. */
function tasksOpenWithRework(): WorkflowActionProjection {
  const base = specificationWorkflowProjection('tasks-open');

  return {
    ...base,
    actions: {
      ...base.actions,
      finish: {
        ...base.actions.finish!,
        transitions: [...base.actions.finish!.transitions, backToBreakdown],
      },
    },
  };
}

const finishButton = () =>
  within(screen.getByRole('dialog')).getByRole<HTMLButtonElement>('button', {
    name: 'Finish step',
  });

describe('manual workflow execution', () => {
  it.each(['gate action', 'next attempt'] as const)(
    'resets the attachment lookup after a parent-controlled %s',
    async (reason) => {
      const gateAction = vi.fn();
      function Harness() {
        const [attempt, setAttempt] = useState(1);
        const base = taskWorkflowProjection('spike-gate');
        const projection: WorkflowActionProjection = {
          ...base,
          position:
            base.position.kind === 'active'
              ? { ...base.position, attempt: { ...base.position.attempt, number: attempt } }
              : base.position,
          actions: {
            ...base.actions,
            finish: { ...base.actions.finish!, attempt },
          },
        };

        return (
          <>
            <button onClick={() => setAttempt(2)}>Publish next attempt</button>
            <WorkflowNow
              subject={{ specId: SPEC, taskId: TASK }}
              projection={projection}
              headingId="now"
              links={{}}
              artifactOptions={[
                { value: 'overview.md', label: 'Overview' },
                { value: 'notes.md', label: 'Notes' },
              ]}
              gateAction={() => ({ label: 'Create findings', onSelect: gateAction })}
            />
          </>
        );
      }

      renderWith(<Harness />);
      fireEvent.click(screen.getByRole('button', { name: 'Finish step' }));
      fireEvent.click(screen.getByRole('radio', { name: /^Done/ }));
      fireEvent.change(screen.getByRole('textbox', { name: 'Feedback (optional)' }), {
        target: { value: 'Keep this evidence.' },
      });
      const lookup = screen.getByRole('combobox', { name: 'Attach document' });
      act(() => lookup.focus());
      fireEvent.change(lookup, { target: { value: 'overview' } });
      fireEvent.keyDown(lookup, { key: 'ArrowDown', code: 'ArrowDown' });
      fireEvent.click(await screen.findByRole('option', { name: /overview.md/ }));
      fireEvent.change(lookup, { target: { value: 'notes' } });
      await screen.findByRole('option', { name: /notes.md/ });
      expect((lookup as HTMLInputElement).value).toBe('notes');

      if (reason === 'gate action') {
        // Dispatch the parent's gate action while the lookup is still open: closing via
        // Escape first would clear its query independently and hide the regression.
        fireEvent.click(
          within(screen.getByRole('dialog', { hidden: true })).getByText('Create findings'),
        );
        expect(gateAction).toHaveBeenCalledOnce();
      } else {
        // External projection publication can occur while the modal owns interaction.
        fireEvent.click(screen.getByText('Publish next attempt'));
      }

      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      fireEvent.click(screen.getByRole('button', { name: 'Finish step' }));
      expect(
        screen.getByRole<HTMLInputElement>('combobox', { name: 'Attach document' }).value,
      ).toBe('');
      if (reason === 'gate action') {
        const feedback = screen.getByRole<HTMLTextAreaElement>('textbox', {
          name: 'Feedback (optional)',
        });
        expect(feedback.value).toBe('Keep this evidence.');
        await waitFor(() => expect(document.activeElement).toBe(feedback));
        expect(screen.getByRole('list', { name: 'Attached artifacts' }).textContent).toContain(
          'overview.md',
        );
      } else {
        expect(screen.queryByRole('list', { name: 'Attached artifacts' })).toBeNull();
        expect(screen.queryByDisplayValue('Keep this evidence.')).toBeNull();
      }
    },
  );

  it('finishes with a result that demands feedback only once feedback is given', async () => {
    const finish = vi.fn(() => never());
    renderWith(<TaskNowHarness />, {
      execution: fakeExecutionApi({ finish }),
      taskActions: () => Promise.resolve(taskWorkflowProjection('review')),
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Finish step' }));
    // Disabled Finish says why, next to it.
    expect(finishButton().disabled).toBe(true);
    expect(finishButton().getAttribute('aria-describedby')).toBeTruthy();
    expect(
      document.getElementById(finishButton().getAttribute('aria-describedby')!)?.textContent,
    ).toBe('Choose a result to finish.');
    fireEvent.click(screen.getByRole('radio', { name: /Changes requested/ }));

    expect(screen.getByRole('alert').textContent).toBe(
      'This result needs feedback for the next step.',
    );
    expect(finishButton().disabled).toBe(true);
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Keep the return URL.' } });
    fireEvent.click(finishButton());

    await waitFor(() =>
      expect(finish).toHaveBeenCalledWith(
        { specId: SPEC, taskId: TASK },
        {
          step: 'review',
          attempt: 1,
          result: 'fail',
          feedback: 'Keep the return URL.',
        },
      ),
    );
    // A finish in progress cannot be sent twice.
    const pending = within(screen.getByRole('dialog')).getByRole<HTMLButtonElement>('button', {
      name: 'Finishing…',
    });
    expect(pending.disabled).toBe(true);
    fireEvent.click(pending);
    expect(finish).toHaveBeenCalledTimes(1);
  });

  it('keeps Finish disabled for a result whose exit gate is unmet; other results stay available', async () => {
    renderWith(<TaskNowHarness />, {
      taskActions: () => Promise.resolve(taskWorkflowProjection('spike-gate')),
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Finish step' }));
    fireEvent.click(screen.getByRole('radio', { name: /^Done/ }));

    expect(screen.getByRole('list', { name: 'Needed to finish with Done' }).textContent).toContain(
      'A findings document · not yet',
    );
    expect(finishButton().disabled).toBe(true);
    expect(
      within(screen.getByRole('dialog')).getByText(
        'Not everything needed for this result is done yet.',
      ),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole('radio', { name: /Not worth pursuing/ }));
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Too slow.' } });
    expect(finishButton().disabled).toBe(false);
  });

  it('chooses the only result already and names a result without a label by its readable id', async () => {
    const review = taskWorkflowProjection('review');
    const only = { ...review.actions.finish!.transitions[0]!, id: 'ready-for-merge' };
    delete (only as { label?: string }).label;
    delete (only as { result?: string }).result;
    renderWith(<TaskNowHarness />, {
      taskActions: () =>
        Promise.resolve({
          ...review,
          actions: {
            ...review.actions,
            finish: { ...review.actions.finish!, transitions: [only] },
          },
        }),
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Finish step' }));

    const radio = screen.getByRole<HTMLInputElement>('radio', { name: /Ready for merge/ });
    expect(radio.getAttribute('aria-checked') ?? String(radio.checked)).toBe('true');
    expect(finishButton().disabled).toBe(only.feedback === 'required');
  });

  it('re-opens the first start on the new revision when the workflow changed meanwhile', async () => {
    let version = 4;
    const start = vi.fn(() => {
      version = 5;

      return Promise.reject(refusal('WORKFLOW_DEFINITION_CHANGED'));
    });
    renderWith(<TaskNowHarness />, {
      execution: fakeExecutionApi({ start }),
      taskActions: () => Promise.resolve(taskWorkflowProjection('first-start', { version })),
    });
    const options = await screen.findByRole('button', { name: 'Other ways to run this step' });
    fireEvent.pointerDown(options, { button: 0, ctrlKey: false });
    fireEvent.click(options);
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Execute manually' }));
    const dialog = screen.getByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Start Design' }));

    await waitFor(() =>
      expect(within(dialog).getByRole('alert').textContent).toContain(
        'You confirmed rev 4, but Build and review is now rev 5.',
      ),
    );
    expect(start).toHaveBeenCalledWith(
      { specId: SPEC, taskId: TASK },
      { expectedWorkflowRevision: 'rev-build-4' },
    );
    fireEvent.click(await within(dialog).findByRole('button', { name: 'Start with rev 5' }));
    await waitFor(() =>
      expect(start).toHaveBeenLastCalledWith(
        { specId: SPEC, taskId: TASK },
        { expectedWorkflowRevision: 'rev-build-5' },
      ),
    );
  });

  it('shows what blocks a Close, grouped in order, with only Dismiss', () => {
    renderWith(
      <CloseSpecificationDialog
        open
        onOpenChange={vi.fn()}
        specId={SPEC}
        specTitle="Single sign-on"
        projection={specificationWorkflowProjection('close-blocked')}
        tasks={new Map([['t-02', { id: 't-02', title: 'Token exchange', state: 'In progress' }]])}
        onAbandonInstead={vi.fn()}
        onSeeWorkflow={vi.fn()}
        onSeeTasks={vi.fn()}
        onOpenTask={vi.fn()}
        onClosed={vi.fn()}
      />,
    );
    const dialog = screen.getByRole('dialog');

    expect(closeRows(dialog)).toEqual([
      'The workflow is waiting for 1 task',
      '1 document is being saved',
      'Not going to finish this work?',
    ]);
    expect(within(dialog).getByRole('button', { name: 'Abandon instead' })).toBeTruthy();
    expect(within(dialog).queryByRole('button', { name: 'Close specification' })).toBeNull();
    // Workflow blockers are not re-checked from here: only Dismiss.
    expect(within(dialog).queryByRole('button', { name: 'Check again' })).toBeNull();
    expect(within(dialog).getAllByRole('button', { name: 'Dismiss' })).toHaveLength(1);
  });

  it('lists the agent Turns running in the worktree beside the workflow blockers, without planning the Close', async () => {
    const execution = fakeExecutionApi({
      closeOccupancy: vi.fn(() =>
        Promise.resolve({
          blockers: [
            {
              kind: 'session-turn-running' as const,
              subjectIds: ['session-1'],
              message: 'display only',
            },
          ],
        }),
      ),
    });
    renderWith(
      <CloseSpecificationDialog
        open
        onOpenChange={vi.fn()}
        specId={SPEC}
        specTitle="Single sign-on"
        projection={specificationWorkflowProjection('close-blocked')}
        tasks={new Map([['t-02', { id: 't-02', title: 'Token exchange', state: 'In progress' }]])}
        onSeeWorkflow={vi.fn()}
        onSeeTasks={vi.fn()}
        onOpenTask={vi.fn()}
        onClosed={vi.fn()}
      />,
      { execution },
    );
    const dialog = screen.getByRole('dialog');

    await waitFor(() =>
      expect(closeRows(dialog)).toEqual([
        'An agent is working in the worktree',
        'The workflow is waiting for 1 task',
        '1 document is being saved',
      ]),
    );
    expect(execution.closeOccupancy).toHaveBeenCalledWith(SPEC, expect.anything());
    expect(execution.closePreview).not.toHaveBeenCalled();
  });

  it('abandons only with a reason', async () => {
    const abandon = vi.fn(() => never());
    renderWith(
      <AbandonSpecificationDialog
        open
        onOpenChange={vi.fn()}
        specId={SPEC}
        specTitle="Single sign-on"
        projection={specificationWorkflowProjection('waiting')}
        tasks={new Map()}
        unfinishedTasks={[{ id: 't-02', title: 'Token exchange', state: 'In progress' }]}
        activeTasks={[]}
        onOpenTask={vi.fn()}
      />,
      { execution: fakeExecutionApi({ abandon }) },
    );
    const submit = screen.getByRole<HTMLButtonElement>('button', {
      name: 'Abandon specification',
    });

    expect(submit.disabled).toBe(true);
    fireEvent.change(screen.getByRole('textbox'), { target: { value: '  Contract cancelled. ' } });
    fireEvent.click(submit);
    await waitFor(() => expect(abandon).toHaveBeenCalledWith(SPEC, 'Contract cancelled.'));
  });

  describe('the secured agent work an abandon keeps', () => {
    const work = (disposition: 'set-aside' | 'discard', attempt: number, count: number) => ({
      disposition,
      attemptId: `00000000-0000-4000-8000-00000000000${String(attempt)}`,
      subject: { kind: 'task' as const, specId: SPEC, taskId: 't-04' },
      step: 'implement',
      stepTitle: 'Implementation',
      attempt,
      ended: 'interrupted' as const,
      at: '2026-12-16T10:00:00Z',
      sha: 'a'.repeat(40),
      base: 'b'.repeat(40),
      paths: ['src/a.ts'],
      count,
      restore: { kind: 'available' as const, tier: 'A' as const },
    });
    const readable = { items: [work('set-aside', 2, 3), work('discard', 1, 1)] };
    const unread = () =>
      Promise.reject(
        new ApiError({
          kind: 'server',
          operation: 'workflow.secured-work',
          outcome: 'not-applied',
          retryable: false,
        }),
      );
    const UNREADABLE = 'Stashed and discarded work could not be read. If there is any, it is kept.';
    const abandonDialog = (open = true) => (
      <AbandonSpecificationDialog
        open={open}
        onOpenChange={vi.fn()}
        specId={SPEC}
        specTitle="Single sign-on"
        projection={specificationWorkflowProjection('waiting')}
        tasks={new Map()}
        unfinishedTasks={[]}
        activeTasks={[]}
        onOpenTask={vi.fn()}
      />
    );

    it('names it, and what it means for the Close', async () => {
      const listSecuredWork = vi.fn(() => Promise.resolve(readable));
      renderWith(abandonDialog(), { execution: fakeExecutionApi({ listSecuredWork }) });

      const item = (await screen.findByText(/^Kept: /)).closest('li')!;
      expect(listSecuredWork).toHaveBeenCalledWith({ specId: SPEC }, expect.anything(), {
        all: true,
      });
      expect(item.textContent).toContain(
        'Kept: stashed changes of t-04 (3 files), discarded work of t-04 (1 file).',
      );
      expect(item.textContent).toContain(
        'Stashed changes block closing until restored or dropped; discarded work is deleted on close.',
      );
      expect(within(item).queryByRole('status')).toBeNull();
    });

    it.each([
      ['is still read', () => never(), 'Checking for stashed and discarded work…'],
      ['could not be read', unread, UNREADABLE],
      [
        'could not be read by the Engine',
        () => Promise.resolve({ items: [], unreadable: true as const }),
        UNREADABLE,
      ],
    ])('says that it %s', async (_state, listSecuredWork, line) => {
      renderWith(abandonDialog(), {
        execution: fakeExecutionApi({ listSecuredWork: vi.fn(listSecuredWork) }),
      });

      const status = await screen.findByText(line);
      expect(status.getAttribute('role')).toBe('status');
      expect(screen.getAllByRole('listitem')).toContain(status.parentElement);
    });

    it('names what can be read beside a line for what cannot', async () => {
      renderWith(abandonDialog(), {
        execution: fakeExecutionApi({
          listSecuredWork: vi.fn(() => Promise.resolve({ ...readable, unreadable: true as const })),
        }),
      });

      const item = (await screen.findByText(/^Kept: stashed changes of t-04/)).closest('li')!;
      expect(within(item).getByRole('status').textContent).toBe(
        'Some stashed or discarded work could not be read. It is kept.',
      );
    });

    it('reads it again when the dialog reopens after a failure', async () => {
      const listSecuredWork = vi
        .fn(() =>
          Promise.resolve<Awaited<ReturnType<WorkflowExecutionApi['listSecuredWork']>>>(readable),
        )
        .mockImplementationOnce(unread);
      let show: (open: boolean) => void = () => undefined;
      function Harness() {
        const [open, setOpen] = useState(true);
        show = setOpen;

        return abandonDialog(open);
      }

      renderWith(<Harness />, { execution: fakeExecutionApi({ listSecuredWork }) });
      await screen.findByText(UNREADABLE);
      act(() => show(false));
      await waitFor(() => expect(screen.queryByText(UNREADABLE)).toBeNull());
      act(() => show(true));

      expect(await screen.findByText(/^Kept: stashed changes of t-04/)).toBeTruthy();
      expect(listSecuredWork).toHaveBeenCalledTimes(2);
    });
  });

  it('closes the Finish dialog when a lost finish turns out recorded, instead of offering a retry', async () => {
    let finished = false;
    const finish = vi.fn(() => {
      finished = true;

      return Promise.reject(
        new ApiError({
          kind: 'network',
          operation: 'workflow',
          outcome: 'unknown',
          retryable: false,
        }),
      );
    });
    renderWith(<TaskNowHarness />, {
      execution: fakeExecutionApi({ finish }),
      taskActions: () => Promise.resolve(taskWorkflowProjection(finished ? 'rework' : 'review')),
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Finish step' }));
    fireEvent.click(screen.getByRole('radio', { name: /^Approved/ }));
    fireEvent.click(finishButton());

    // The refreshed projection is the next attempt: the dialog of the finished one is gone.
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    // Said once the lost finish settles, not while it still runs.
    expect((await screen.findByRole('status')).textContent).toBe(
      'This step was already finished. What you can do now is shown below.',
    );
    expect(finish).toHaveBeenCalledTimes(1);
  });

  it('reports what the finish commit left uncommitted, and only until the next attempt is active (B4)', async () => {
    const finish = vi.fn(() =>
      Promise.resolve({
        subject: { kind: 'task' as const, specId: SPEC, taskId: TASK },
        transition: 'approved',
        position: { state: 'ready' as const, step: 'review' },
        continuation: { kind: 'none' as const, reason: 'on-hold' as const },
        createdTasks: [],
        postActions: [
          {
            action: 'commit-execution-state' as const,
            status: 'completed' as const,
            commit: { paths: ['specs/active/s/.execution/specification.yaml'] },
            held: {
              edited: ['specs/active/s/tasks/a/task.md'],
              paths: ['specs/active/s/tasks/a/task.md', 'specs/active/s/tasks/index.yaml'],
            },
          },
        ],
      }),
    );
    let show: (projection: WorkflowActionProjection) => void = () => undefined;
    function Switching() {
      const [projection, setProjection] = useState(taskWorkflowProjection('review'));
      useEffect(() => {
        show = setProjection;
      }, []);

      return (
        <WorkflowNow
          subject={{ specId: SPEC, taskId: TASK }}
          projection={projection}
          headingId="now"
          links={{}}
          artifactOptions={[]}
        />
      );
    }

    renderWith(<Switching />, { execution: fakeExecutionApi({ finish }) });
    fireEvent.click(await screen.findByRole('button', { name: 'Finish step' }));
    fireEvent.click(screen.getByRole('radio', { name: /^Approved/ }));
    fireEvent.click(finishButton());
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    // The finished attempt has no Finish any more: the commit's own result is shown beside it.
    const finished = taskWorkflowProjection('review');
    act(() => show({ ...finished, actions: {} }));
    const held =
      'The step is finished. specs/active/s/tasks/a/task.md changed outside SpecFlow after ' +
      'SpecFlow wrote it, so the files of its Task, and of Tasks added or removed since, stay ' +
      'uncommitted; the rest of the workflow state ' +
      'is committed. Commit those files in Branch → Commit; otherwise Close includes them.';
    expect(screen.getByText(held)).toBeTruthy();

    // The next attempt is active: the earlier commit's note does not carry over into it.
    act(() => show(taskWorkflowProjection('rework')));
    expect(screen.queryByText(held)).toBeNull();
  });

  it.each([
    [
      'a held shared file',
      {
        action: 'commit-execution-state' as const,
        status: 'completed' as const,
        commit: { paths: ['specs/active/s/.execution/tasks/a.yaml'] },
        held: {
          edited: [],
          paths: ['specs/active/s/tasks/index.yaml'],
          shared: ['specs/active/s/tasks/index.yaml'],
        },
      },
      'The step is finished. The shared workflow files stay uncommitted because they also hold ' +
        'other uncommitted workflow changes, and so do the files of any Task this change adds or ' +
        'removes (specs/active/s/tasks/index.yaml). Commit them in Branch → Commit.',
    ],
    [
      'a commit not made for a replayed finish',
      {
        action: 'commit-execution-state' as const,
        status: 'skipped' as const,
        reason: 'no-operation',
      },
      'The step is finished. SpecFlow made no commit now, because this change was already ' +
        'recorded earlier. If its files are still uncommitted, commit them in Branch → Commit.',
    ],
  ])(
    'says the finish succeeded but its commit left files to commit from the Branch page: %s',
    async (_case, postAction, note) => {
      let finished = false;
      const finish = vi.fn(() => {
        finished = true;

        return Promise.resolve({
          subject: { kind: 'task' as const, specId: SPEC, taskId: TASK },
          transition: 'approved',
          position: { state: 'ready' as const, step: 'review' },
          continuation: { kind: 'none' as const, reason: 'on-hold' as const },
          createdTasks: [],
          postActions: [postAction],
        });
      });
      // The finished attempt has no Finish any more: the commit's own result is shown beside it.
      renderWith(<TaskNowHarness />, {
        execution: fakeExecutionApi({ finish }),
        taskActions: () =>
          Promise.resolve(
            finished
              ? { ...taskWorkflowProjection('review'), actions: {} }
              : taskWorkflowProjection('review'),
          ),
      });
      fireEvent.click(await screen.findByRole('button', { name: 'Finish step' }));
      fireEvent.click(screen.getByRole('radio', { name: /^Approved/ }));
      fireEvent.click(finishButton());
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

      expect(await screen.findByText(note)).toBeTruthy();
      expect(screen.queryByText(/changed outside SpecFlow/)).toBeNull();
    },
  );

  it('keeps the drafts a producing step made earlier unless the owner unticks them', async () => {
    const finish = vi.fn(() => never());
    const producing = producingProjection();
    renderWith(<TaskNowHarness />, {
      execution: fakeExecutionApi({ finish }),
      taskActions: () => Promise.resolve(producing),
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Finish step' }));
    fireEvent.click(screen.getByRole('radio', { name: /^Approved/ }));
    fireEvent.click(screen.getByRole('checkbox', { name: 't-08 · Audit log' }));
    fireEvent.click(finishButton());

    await waitFor(() =>
      expect(finish).toHaveBeenCalledWith(
        { specId: SPEC, taskId: TASK },
        {
          step: 'review',
          attempt: 1,
          result: 'pass',
          tasks: [{ id: 't-09', title: 'Sign-out', type: 'ui', dependsOn: ['t-08'] }],
        },
      ),
    );
  });

  it('shows what still holds the Specification when the Close itself is refused', async () => {
    // `CLOSE_BLOCKED` carries its blockers at the top of the body (not in `details`).
    const blocked = refusal('CLOSE_BLOCKED', 409);
    (blocked.cause as { data: Record<string, unknown> }).data.blockers = closeBlockers;
    const close = vi.fn(() => Promise.reject(blocked));
    renderWith(
      <CloseSpecificationDialog
        open
        onOpenChange={vi.fn()}
        specId={SPEC}
        specTitle="Single sign-on"
        projection={specificationWorkflowProjection('abandoned')}
        tasks={new Map([['t-02', { id: 't-02', title: 'Token exchange', state: 'Draft' }]])}
        onSeeWorkflow={vi.fn()}
        onSeeTasks={vi.fn()}
        onOpenTask={vi.fn()}
        onClosed={vi.fn()}
      />,
      {
        execution: fakeExecutionApi({
          closePreview: vi.fn(() => Promise.resolve(planned)),
          close,
        }),
      },
    );
    const submit = await screen.findByRole<HTMLButtonElement>('button', {
      name: 'Close specification',
    });
    await waitFor(() => expect(submit.disabled).toBe(false));
    fireEvent.click(submit);

    await waitFor(() => expect(close).toHaveBeenCalledWith(SPEC, { operationId: 'op-1' }));
    expect(await screen.findByText('Cannot close yet')).toBeTruthy();
    // The projection is not on a wait step: no "waiting for tasks".
    expect(closeRows(screen.getByRole('dialog'))).toEqual([
      'The workflow has not ended',
      '1 unfinished task',
      '1 document is being saved',
    ]);
  });

  it('names the repository preconditions before the confirm', async () => {
    const refused = refusal('CLOSE_PREFLIGHT', 422);
    (refused.cause as { data: Record<string, unknown> }).data.repository = [
      {
        kind: 'uncommitted-changes',
        checkout: 'specification',
        workspaceId: '7b1e2c3d-4f5a-4b6c-8d7e-9f0a1b2c3d4e',
        paths: [{ path: 'specs/active/sso/overview.md', scope: 'specification' }],
        count: 3,
        specificationCount: 1,
      },
      {
        kind: 'integration-target-missing',
        sourceCheckout: 'linked',
        candidates: [{ branch: 'develop', facts: ['primary-checkout'] }],
        otherBranches: [],
        otherBranchCount: 0,
      },
    ];
    const close = vi.fn(never);
    renderWith(
      <CloseSpecificationDialog
        open
        onOpenChange={vi.fn()}
        specId={SPEC}
        specTitle="Single sign-on"
        projection={specificationWorkflowProjection('abandoned')}
        tasks={new Map()}
        onSeeWorkflow={vi.fn()}
        onSeeTasks={vi.fn()}
        onOpenTask={vi.fn()}
        onClosed={vi.fn()}
      />,
      {
        execution: fakeExecutionApi({
          closePreview: vi.fn(() => Promise.reject(refused)),
          close,
        }),
      },
    );

    const dialog = screen.getByRole('dialog');
    expect(await within(dialog).findByText('Cannot close yet')).toBeTruthy();
    expect(closeRows(dialog)).toEqual([
      'There are uncommitted changes',
      'No integration branch configured',
    ]);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Show files' }));
    expect(within(dialog).getByText('Commit or discard them.')).toBeTruthy();
    expect(within(dialog).getByText('specs/active/sso/overview.md')).toBeTruthy();
    expect(within(dialog).getByText('and 2 more')).toBeTruthy();
    // Nothing to confirm while the repository holds the Close: Dismiss, or check again.
    expect(within(dialog).queryByRole('button', { name: 'Close specification' })).toBeNull();
    expect(within(dialog).getByRole('button', { name: 'Check again' })).toBeTruthy();
    expect(close).not.toHaveBeenCalled();
  });

  it('checks again by itself while saved documents are being committed, then names the real blockers', async () => {
    const pending = refusal('DOCUMENT_COMMITS_PENDING', 409, { cause: 'commit-pending' });
    const dirty = refusal('CLOSE_PREFLIGHT', 422);
    (dirty.cause as { data: Record<string, unknown> }).data.repository = [
      {
        kind: 'uncommitted-changes',
        checkout: 'specification',
        workspaceId: '1c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f',
        paths: [{ path: 'notes.txt', scope: 'other' }],
        count: 1,
        specificationCount: 0,
      },
    ];
    const closePreview = vi
      .fn<WorkflowExecutionApi['closePreview']>()
      .mockRejectedValueOnce(pending)
      .mockRejectedValue(dirty);
    renderWith(
      <CloseSpecificationDialog
        open
        onOpenChange={vi.fn()}
        specId={SPEC}
        specTitle="Single sign-on"
        projection={specificationWorkflowProjection('abandoned')}
        tasks={new Map()}
        onSeeWorkflow={vi.fn()}
        onSeeTasks={vi.fn()}
        onOpenTask={vi.fn()}
        onClosed={vi.fn()}
        documentCommitRecheck={{ intervalMs: 200, attempts: 20 }}
      />,
      { execution: fakeExecutionApi({ closePreview }) },
    );
    const dialog = screen.getByRole('dialog');

    expect(await within(dialog).findByText('Saving document commits…')).toBeTruthy();
    expect(within(dialog).queryByRole('alert')).toBeNull();

    expect(await within(dialog).findByText(/There are uncommitted changes/)).toBeTruthy();
    expect(closePreview).toHaveBeenCalledTimes(2);
    expect(within(dialog).queryByText('Saving document commits…')).toBeNull();
  });

  it('stops checking after a bounded wait for document commits and offers to check again', async () => {
    const pending = refusal('DOCUMENT_COMMITS_PENDING', 409, { cause: 'commit-pending' });
    const closePreview = vi.fn<WorkflowExecutionApi['closePreview']>(() => Promise.reject(pending));
    renderWith(
      <CloseSpecificationDialog
        open
        onOpenChange={vi.fn()}
        specId={SPEC}
        specTitle="Single sign-on"
        projection={specificationWorkflowProjection('abandoned')}
        tasks={new Map()}
        onSeeWorkflow={vi.fn()}
        onSeeTasks={vi.fn()}
        onOpenTask={vi.fn()}
        onClosed={vi.fn()}
        documentCommitRecheck={{ intervalMs: 20, attempts: 3 }}
      />,
      { execution: fakeExecutionApi({ closePreview }) },
    );
    const dialog = screen.getByRole('dialog');

    expect(
      await within(dialog).findByText('Documents are still being committed. Wait a moment.'),
    ).toBeTruthy();
    expect(closePreview).toHaveBeenCalledTimes(3);
    expect(within(dialog).queryByText('Saving document commits…')).toBeNull();

    fireEvent.click(within(dialog).getByRole('button', { name: 'Check again' }));
    await waitFor(() => expect(closePreview).toHaveBeenCalledTimes(6));
    expect(await within(dialog).findByText('Could not check whether it can close')).toBeTruthy();
  });

  it('names which specification and which files hold the Close, and how to commit them', async () => {
    const held = refusal('DOCUMENT_COMMITS_PENDING', 409, {
      cause: 'commit-uncommitted',
      uncommitted: {
        reasons: ['auto-commit-off'],
        policy: { documents: 'manual', source: 'default' },
        owners: [
          {
            kind: 'specification',
            specId: '1c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f',
            title: 'Passkeys',
            workflowState: 0,
            documents: 10,
            count: 10,
            paths: Array.from({ length: 8 }, (_, i) => `specs/active/passkeys/notes-${i}.md`),
          },
        ],
        unreadable: 0,
      },
    });
    renderWith(
      <CloseSpecificationDialog
        open
        onOpenChange={vi.fn()}
        specId={SPEC}
        specTitle="Single sign-on"
        projection={specificationWorkflowProjection('abandoned')}
        tasks={new Map()}
        onSeeWorkflow={vi.fn()}
        onSeeTasks={vi.fn()}
        onOpenTask={vi.fn()}
        onClosed={vi.fn()}
      />,
      { execution: fakeExecutionApi({ closePreview: vi.fn(() => Promise.reject(held)) }) },
    );
    const dialog = screen.getByRole('dialog');

    // An explained blocking state, not a failed check.
    expect(await within(dialog).findByText('Some files are not committed')).toBeTruthy();
    expect(within(dialog).queryByRole('alert')).toBeNull();
    expect(within(dialog).queryByText(/Could not check/)).toBeNull();
    expect(
      within(dialog).getByText("Commit them in that specification's Documents or with Git."),
    ).toBeTruthy();
    expect(closeRows(dialog)).toEqual(['Passkeys · 10 files']);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Show files' }));
    expect(within(dialog).getByText('specs/active/passkeys/notes-0.md')).toBeTruthy();
    expect(within(dialog).getByText('and 2 more')).toBeTruthy();
    expect(within(dialog).getByText('Do not discard them, Git has no copy.')).toBeTruthy();
    // Not the repository blocker: these are files SpecFlow wrote, not a dirty checkout.
    expect(within(dialog).queryByText('Uncommitted files', { exact: false })).toBeNull();
    expect(within(dialog).queryByRole('button', { name: 'Close specification' })).toBeNull();
  });

  it('says the repository is being checked, then shows one outcome for an abandoned Specification', async () => {
    let answer: (value: typeof planned) => void = () => undefined;
    const closePreview = vi.fn(
      () =>
        new Promise<typeof planned>((resolve) => {
          answer = resolve;
        }),
    );
    renderWith(
      <CloseSpecificationDialog
        open
        onOpenChange={vi.fn()}
        specId={SPEC}
        specTitle="Single sign-on"
        projection={specificationWorkflowProjection('abandoned')}
        tasks={new Map()}
        onSeeWorkflow={vi.fn()}
        onSeeTasks={vi.fn()}
        onOpenTask={vi.fn()}
        onClosed={vi.fn()}
      />,
      { execution: fakeExecutionApi({ closePreview }) },
    );
    const dialog = screen.getByRole('dialog');

    expect(await within(dialog).findByText('Checking whether it can close…')).toBeTruthy();
    // Only Cancel while checking: nothing to confirm yet.
    expect(within(dialog).queryByRole('button', { name: 'Close specification' })).toBeNull();

    await waitFor(() => expect(closePreview).toHaveBeenCalled());
    act(() => answer(planned));

    const submit = await within(dialog).findByRole<HTMLButtonElement>('button', {
      name: 'Close specification',
    });
    expect(submit.disabled).toBe(false);
    expect(within(dialog).queryByText(/Checking whether/)).toBeNull();
    expect(closeRows(dialog)).toEqual(['The Specification was abandoned']);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Show', expanded: false }));
    expect(within(dialog).getByText(/Recorded as not delivered\.$/)).toBeTruthy();
  });
  it('names the open Tasks that keep the Specification from completing, in Now and in Finish', () => {
    renderWith(
      <WorkflowNow
        subject={{ specId: SPEC }}
        projection={tasksOpenWithRework()}
        headingId="now"
        links={{ tasks: vi.fn() }}
        artifactOptions={[]}
      />,
    );
    const open = `t-02 is in progress, ${TASK} waits for other tasks`;

    expect(document.querySelector('[data-now-tasks-open]')?.textContent).toBe(
      `To finish with Accepted, every task must be done or cancelled. Open: ${open}. See Tasks`,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Finish step' }));
    fireEvent.click(screen.getByRole('radio', { name: /^Accepted/ }));

    expect(
      within(screen.getByRole('dialog')).getByText(
        `This result completes the specification, so every task must be done or cancelled first. Open: ${open}.`,
      ),
    ).toBeTruthy();
    expect(finishButton().disabled).toBe(true);
  });

  it('keeps Finish step off the Overview main actions while every result waits for open Tasks', () => {
    renderWith(
      <WorkflowNow
        subject={{ specId: SPEC }}
        projection={specificationWorkflowProjection('tasks-open')}
        headingId="now"
        links={{ tasks: vi.fn() }}
        artifactOptions={[]}
        specification={{ specId: SPEC }}
      />,
    );

    expect(screen.queryByRole('button', { name: 'Finish step' })).toBeNull();
    expect(screen.getByRole('button', { name: 'See Tasks' })).toBeTruthy();
  });

  it('offers an unmet gate as the Overview main action only when meeting it would make a result available', () => {
    const base = specificationWorkflowProjection('tasks-open');
    const accepted = base.actions.finish!.transitions[0]!;
    const noteGate = {
      id: 'note',
      type: 'document' as const,
      label: 'A note',
      labelDeclared: true,
      documentType: 'note',
      requiredSections: [],
      scope: { kind: 'specification' as const, specId: SPEC },
      status: 'unsatisfied' as const,
      reason: 'no-document' as const,
    };
    const withTransitions = (
      transitions: NonNullable<WorkflowActionProjection['actions']['finish']>['transitions'],
    ): WorkflowActionProjection => ({
      ...base,
      actions: { ...base.actions, finish: { ...base.actions.finish!, transitions } },
    });
    const gated = { ...accepted, gates: [noteGate] };
    const render = (projection: WorkflowActionProjection) =>
      renderWith(
        <WorkflowNow
          subject={{ specId: SPEC }}
          projection={projection}
          headingId="now"
          links={{ tasks: vi.fn() }}
          artifactOptions={[]}
          gateAction={() => ({ label: 'Create note', onSelect: vi.fn() })}
          specification={{ specId: SPEC }}
        />,
      );

    // The only result waits for open Tasks: its gate would not help.
    const first = render(withTransitions([gated]));
    expect(screen.queryByRole('button', { name: 'Finish step' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Create note' })).toBeNull();
    first.unmount();

    // Another result only needs the gate: meeting it makes that result available.
    render(
      withTransitions([
        gated,
        {
          id: 'rejected',
          label: 'Rejected',
          target: { kind: 'step', step: 'breakdown' },
          feedback: 'required',
          unavailable: 'gate-unsatisfied',
          gates: [noteGate],
        },
      ]),
    );
    // The fix is the main action; Finish step stays beside it as the one secondary action.
    const actions = document.querySelector('[data-slot="workflow-actions"]')!;
    expect(
      within(actions as HTMLElement)
        .getAllByRole('button')
        .map((button) => button.textContent),
    ).toEqual(['Create note', 'Finish step']);
  });

  describe("the breakdown's drafts gate", () => {
    const i18n = createSpecFlowI18n('en');
    const renderDrafts = (failing: number, gateOf?: (failing: number) => DocumentGateStatus) => {
      const onOpen = vi.fn();
      const onNewTask = vi.fn();
      renderWith(
        <WorkflowNow
          subject={{ specId: SPEC }}
          projection={breakdownWithDraftsGate(failing, undefined, gateOf)}
          headingId="now"
          links={{ tasks: vi.fn() }}
          artifactOptions={[]}
          // As the Specification's Now builds it: the fix opens the first failing draft.
          gateAction={(gate) => {
            const fix = draftsGateFix(i18n.t, gate);

            return fix
              ? {
                  ...fix,
                  onSelect: () => {
                    onOpen(fix.taskId);
                  },
                }
              : undefined;
          }}
          gateTask={{ href: (taskId) => `/tasks/${taskId}`, onOpen }}
          specification={{ specId: SPEC, onNewTask }}
        />,
      );

      return { onOpen, onNewTask };
    };

    // The DS Button's variant, from its recipe's fill.
    const variantOf = (button: HTMLElement) =>
      button.classList.contains('bg-action-primary')
        ? 'primary'
        : button.classList.contains('bg-action-secondary')
          ? 'secondary'
          : 'ghost';

    const actionRow = () =>
      within(document.querySelector<HTMLElement>('[data-slot="workflow-actions"]')!)
        .getAllByRole('button')
        .map((button) => [button.textContent, variantOf(button)]);

    it('makes Prepare scope (the first failing Task) the main action; New task is never the primary', () => {
      const { onOpen } = renderDrafts(2);

      expect(actionRow()).toEqual([
        ['Prepare scope', 'primary'],
        ['Finish step', 'secondary'],
        ['New task', 'ghost'],
      ]);
      expect(
        screen.getByText(
          'To finish, write the scope of each listed task or use its initial content as scope.',
        ),
      ).toBeTruthy();
      fireEvent.click(screen.getByRole('button', { name: 'Prepare scope' }));
      expect(onOpen).toHaveBeenCalledWith('cutoff-calibration');
    });

    it('names another document type in the fix: Open task, and every condition the gate declares', () => {
      const { onOpen } = renderDrafts(2, testPlanDraftsGate);

      expect(actionRow()[0]).toEqual(['Open task', 'primary']);
      expect(
        screen.getByText(
          'To finish, each listed task needs a Test plan document with a Verification section, written or its initial content accepted.',
        ),
      ).toBeTruthy();
      const drafts = document.querySelector<HTMLElement>('[data-gate-drafts]')!;
      expect(drafts.closest('li')?.textContent).toContain(
        "Each draft task's Test plan document is written and has a Verification section · not yet · 2 tasks do not meet it:",
      );
      fireEvent.click(screen.getByRole('button', { name: 'Open task' }));
      expect(onOpen).toHaveBeenCalledWith('cutoff-calibration');
    });

    it('lists the failing Tasks as links under the condition in Done when', () => {
      const { onOpen } = renderDrafts(2);

      const drafts = document.querySelector<HTMLElement>('[data-gate-drafts]')!;
      expect(drafts.closest('li')?.textContent).toContain(
        'not yet · 2 tasks have initial content only:',
      );
      const links = within(drafts).getAllByRole('link');
      expect(links.map((link) => [link.textContent, link.getAttribute('href')])).toEqual([
        ['Calibrate and document the cutoff', '/tasks/cutoff-calibration'],
        ['Drop vector-only hits below minSimilarity', '/tasks/fusion-cutoff'],
      ]);
      fireEvent.click(links[1]!);
      expect(onOpen).toHaveBeenCalledWith('fusion-cutoff');
    });

    it('shows the first three and "Show N more" for the rest', () => {
      renderDrafts(5);

      const drafts = document.querySelector<HTMLElement>('[data-gate-drafts]')!;
      expect(within(drafts).getAllByRole('link')).toHaveLength(3);
      const more = within(drafts).getByRole('button', { name: 'Show 2 more' });
      expect(more.getAttribute('aria-expanded')).toBe('false');
      fireEvent.click(more);
      expect(within(drafts).getAllByRole('link')).toHaveLength(5);
      expect(within(drafts).getByRole('button', { name: 'Show less' })).toBeTruthy();
    });

    it('shows a fourth Task rather than "Show 1 more"', () => {
      renderDrafts(4);

      const drafts = document.querySelector<HTMLElement>('[data-gate-drafts]')!;
      expect(within(drafts).getAllByRole('link')).toHaveLength(4);
      expect(within(drafts).queryByRole('button')).toBeNull();
    });

    it('lists the same links in the Finish dialog; one closes the dialog and keeps the draft', () => {
      const { onOpen } = renderDrafts(2);

      fireEvent.click(screen.getByRole('button', { name: 'Finish step' }));
      const dialog = screen.getByRole('dialog');
      const link = within(dialog).getByRole('link', {
        name: 'Drop vector-only hits below minSimilarity',
      });
      // The links are the fix: no other action repeats them in the list.
      expect(within(dialog).queryByRole('button', { name: /^Open / })).toBeNull();
      fireEvent.click(link);
      expect(onOpen).toHaveBeenCalledWith('fusion-cutoff');
      expect(screen.queryByRole('dialog')).toBeNull();
    });

    it('lets Finish step lead again once every draft has its scope', () => {
      renderDrafts(0);

      expect(actionRow()[0]).toEqual(['Finish step', 'primary']);
      expect(document.querySelector('[data-gate-drafts]')).toBeNull();
    });

    describe('with drafts the finish cancels (unticked)', () => {
      const finishWith = (
        projection: WorkflowActionProjection,
        finish: WorkflowExecutionApi['finish'] = vi.fn(() => never()),
      ) => {
        renderWith(
          <WorkflowNow
            subject={{ specId: SPEC }}
            projection={projection}
            headingId="now"
            links={{ tasks: vi.fn() }}
            artifactOptions={[]}
            gateAction={(gate) => {
              const fix = draftsGateFix(i18n.t, gate);

              return fix ? { ...fix, onSelect: vi.fn() } : undefined;
            }}
            gateTask={{ href: (taskId) => `/tasks/${taskId}`, onOpen: vi.fn() }}
            specification={{ specId: SPEC }}
          />,
          { execution: fakeExecutionApi({ finish }) },
        );
        fireEvent.click(screen.getByRole('button', { name: 'Finish step' }));

        return within(screen.getByRole('dialog'));
      };

      type Dialog = ReturnType<typeof finishWith>;
      const tick = (dialog: Dialog, index: number) => {
        const draft = BREAKDOWN_DRAFTS[index]!;
        fireEvent.click(dialog.getByRole('checkbox', { name: `${draft.taskId} · ${draft.title}` }));
      };

      const gateItem = (dialog: Dialog) =>
        dialog.getByRole('list', { name: 'Needed to finish with Breakdown proposed' });

      it('A and B prepared, C initial content only: unticking C enables Finish, the finish drops C', async () => {
        const finish = vi.fn(() => never());
        const [a, b, c] = BREAKDOWN_DRAFTS;
        // Only C fails the gate; A and B have their scope.
        const dialog = finishWith(breakdownWithDraftsGate(3, 3, lastDraftFails), finish);
        const links = () =>
          within(gateItem(dialog))
            .queryAllByRole('link')
            .map((link) => link.textContent);

        expect(finishButton().disabled).toBe(true);
        expect(links()).toEqual([c.title]);
        expect(gateItem(dialog).textContent).toContain(
          'not yet · 1 task has initial content only:',
        );

        tick(dialog, 2);
        expect(finishButton().disabled).toBe(false);
        expect(gateItem(dialog).textContent).toContain('(met)');
        expect(links()).toEqual([]);

        tick(dialog, 2);
        expect(finishButton().disabled).toBe(true);
        expect(links()).toEqual([c.title]);

        tick(dialog, 2);
        fireEvent.click(finishButton());
        await waitFor(() =>
          expect(finish).toHaveBeenCalledWith(
            { specId: SPEC },
            expect.objectContaining({
              step: 'breakdown',
              tasks: [
                expect.objectContaining({ id: a.taskId }),
                expect.objectContaining({ id: b.taskId }),
              ],
            }),
          ),
        );
      });

      it('enables Finish once the last failing draft is unticked, and disables it when ticked again', () => {
        // Three drafts; only the first still holds its initial content.
        const dialog = finishWith(breakdownWithDraftsGate(1, 3));
        expect(finishButton().disabled).toBe(true);
        expect(within(gateItem(dialog)).getAllByRole('link')).toHaveLength(1);

        tick(dialog, 0);
        expect(finishButton().disabled).toBe(false);
        // The gate reads as met: no failing Task is listed any more.
        expect(gateItem(dialog).textContent).toContain('(met)');
        expect(gateItem(dialog).querySelector('[data-gate-drafts]')).toBeNull();
        expect(dialog.queryByText(/Finish is unavailable for this result/)).toBeNull();

        tick(dialog, 0);
        expect(finishButton().disabled).toBe(true);
        expect(gateItem(dialog).textContent).toContain('(not met)');
        expect(within(gateItem(dialog)).getAllByRole('link')).toHaveLength(1);
      });

      it('keeps Finish off until every failing draft is unticked, listing only those kept', () => {
        const dialog = finishWith(breakdownWithDraftsGate(3, 4));

        tick(dialog, 1);
        expect(finishButton().disabled).toBe(true);
        expect(
          within(gateItem(dialog))
            .getAllByRole('link')
            .map((link) => link.textContent),
        ).toEqual([BREAKDOWN_DRAFTS[0].title, BREAKDOWN_DRAFTS[2].title]);
        expect(gateItem(dialog).textContent).toContain(
          'not yet · 2 tasks have initial content only:',
        );
        tick(dialog, 0);
        expect(finishButton().disabled).toBe(true);
        tick(dialog, 2);
        expect(finishButton().disabled).toBe(false);
      });

      it('keeps Finish off while another gate of the result is unmet', () => {
        const base = breakdownWithDraftsGate(1, 3);
        const proposed = base.actions.finish!.transitions[0]!;
        const dialog = finishWith({
          ...base,
          actions: {
            ...base.actions,
            finish: {
              ...base.actions.finish!,
              transitions: [
                {
                  ...proposed,
                  gates: [
                    ...proposed.gates!,
                    {
                      id: 'plan',
                      type: 'document',
                      label: 'derived',
                      labelDeclared: false,
                      documentType: 'plan',
                      requiredSections: ['Order'],
                      scope: { kind: 'specification', specId: SPEC },
                      status: 'unsatisfied',
                      reason: 'sections-missing',
                      documentId: 'plan',
                      missingSections: ['Order'],
                    },
                  ],
                },
              ],
            },
          },
        });

        tick(dialog, 0);
        expect(finishButton().disabled).toBe(true);
        expect(dialog.getByText('Not everything needed for this result is done yet.')).toBeTruthy();
      });

      it('still shows the Engine refusal when a kept draft depends on the unticked one', async () => {
        const finish = vi.fn(() =>
          Promise.reject(
            refusal('WORKFLOW_INPUT_INVALID', 422, {
              draftConflicts: [
                {
                  kept: BREAKDOWN_DRAFTS[1].taskId,
                  dependsOnCancelled: BREAKDOWN_DRAFTS[0].taskId,
                },
              ],
            }),
          ),
        );
        const dialog = finishWith(breakdownWithDraftsGate(1, 3), finish);

        tick(dialog, 0);
        fireEvent.click(finishButton());

        expect((await screen.findByRole('alert')).textContent).toContain(
          'A draft you keep depends on a draft you unticked. Keep both, or untick both.',
        );
        expect(finish).toHaveBeenCalledWith(
          { specId: SPEC },
          expect.objectContaining({
            step: 'breakdown',
            tasks: BREAKDOWN_DRAFTS.slice(1, 3).map((draft): unknown =>
              expect.objectContaining({ id: draft.taskId }),
            ),
          }),
        );
      });
    });
  });

  it('lets a breakdown complete once its own open drafts are unticked (resolvableByFinish)', async () => {
    const finish = vi.fn(() => never());
    const base = specificationWorkflowProjection('tasks-open');
    const projection = withExits({
      ...base,
      position: {
        kind: 'active',
        step: { id: 'breakdown', title: 'Breakdown', kind: 'work', purpose: '', produces: 'tasks' },
        attempt: { number: 2, startedAt: '2026-11-14T09:30:00Z', actor: dominik },
      },
      actions: {
        finish: {
          step: 'breakdown',
          attempt: 2,
          transitions: [
            {
              id: 'nothing-to-do',
              result: 'empty',
              label: 'Nothing to do',
              target: { kind: 'terminal', outcome: 'completed' },
              feedback: 'optional',
              unavailable: 'tasks-open',
              openTasks: [{ taskId: 't-08', cause: 'draft' }],
              resolvableByFinish: true,
              closableTasks: [{ taskId: 't-08', by: 'left-out' }],
            },
          ],
          drafts: [{ id: 't-08', title: 'Audit log', type: 'backend' }],
        },
      },
    });
    renderWith(
      <WorkflowNow
        subject={{ specId: SPEC }}
        projection={projection}
        headingId="now"
        links={{ tasks: vi.fn() }}
        artifactOptions={[]}
        specification={{ specId: SPEC }}
      />,
      { execution: fakeExecutionApi({ finish }) },
    );

    expect(document.querySelector('[data-now-tasks-open]')?.textContent).toContain(
      'To finish with Nothing to do, leave out the open drafts of this step: untick t-08 when you finish.',
    );
    // The Overview offers Finish step: the dialog itself can close the open Task.
    fireEvent.click(screen.getByRole('button', { name: 'Finish step' }));
    fireEvent.click(screen.getByRole('radio', { name: /^Nothing to do/ }));
    expect(document.querySelector('[data-finish-tasks-open]')?.textContent).toBe(
      'This result completes the specification, so every task must be done or cancelled. Still open: t-08 is a draft. Untick t-08 below: this finish cancels unticked drafts.',
    );
    expect(finishButton().disabled).toBe(true);

    fireEvent.click(screen.getByRole('checkbox', { name: 't-08 · Audit log' }));
    expect(document.querySelector('[data-finish-tasks-open]')?.textContent).toBe(
      'Finishing cancels the drafts you unticked, so no task stays open and the specification completes.',
    );
    fireEvent.click(finishButton());

    await waitFor(() =>
      expect(finish).toHaveBeenCalledWith(
        { specId: SPEC },
        expect.objectContaining({ step: 'breakdown', attempt: 2, result: 'empty', tasks: [] }),
      ),
    );
  });

  it('says which Tasks are undecided before a wait step, and lets the dialog leave out its own drafts', () => {
    const base = specificationWorkflowProjection('tasks-open');
    const accepted = base.actions.finish!.transitions[0]!;
    const { openTasks: _openTasks, ...result } = accepted;
    const show = (undecidedTasks: NonNullable<typeof accepted.undecidedTasks>) =>
      renderWith(
        <WorkflowNow
          subject={{ specId: SPEC }}
          projection={withExits({
            ...base,
            position: {
              kind: 'active',
              step: { id: 'acceptance', title: 'A', kind: 'work', purpose: '', produces: 'tasks' },
              attempt: { number: 1, startedAt: '2026-11-14T09:30:00Z', actor: dominik },
            },
            actions: {
              ...base.actions,
              finish: {
                ...base.actions.finish!,
                transitions: [
                  {
                    ...result,
                    target: { kind: 'step', step: 'implementation' },
                    targetTitle: 'Implementation',
                    unavailable: 'tasks-undecided',
                    undecidedTasks,
                    resolvableByFinish: true,
                  },
                ],
                drafts: [{ id: 't-08', title: 'Audit log', type: 'backend' }],
              },
            },
          })}
          headingId="now"
          links={{ tasks: vi.fn() }}
          artifactOptions={[]}
        />,
      );

    const escalated = show([{ taskId: 't-02', cause: 'escalated', settledBy: ['resume'] }]);
    expect(document.querySelector('[data-now-tasks-open]')?.textContent).toContain(
      'Undecided: t-02 was escalated and waits for a decision.',
    );
    escalated.unmount();

    show([{ taskId: 't-08', cause: 'draft', settledBy: ['approve', 'leave-out'] }]);
    fireEvent.click(screen.getByRole('button', { name: 'Finish step' }));
    fireEvent.click(screen.getByRole('radio', { name: /^Accepted/ }));
    expect(document.querySelector('[data-finish-tasks-undecided]')?.textContent).toContain(
      'Undecided: t-08 is a draft.',
    );
    expect(finishButton().disabled).toBe(true);
    fireEvent.click(screen.getByRole('checkbox', { name: 't-08 · Audit log' }));
    expect(finishButton().disabled).toBe(false);
  });

  it('names the Tasks a finish can only close by a decision, and keeps Finish off until they are cancelled', () => {
    const base = specificationWorkflowProjection('tasks-open');
    const accepted = base.actions.finish!.transitions[0]!;
    renderWith(
      <WorkflowNow
        subject={{ specId: SPEC }}
        projection={{
          ...base,
          actions: {
            ...base.actions,
            finish: {
              ...base.actions.finish!,
              transitions: [
                {
                  ...accepted,
                  // Approved Tasks no attempt runs on: a decision of the finish may cancel them.
                  openTasks: [
                    { taskId: 't-02', cause: 'ready' },
                    { taskId: TASK, cause: 'waiting' },
                  ],
                  resolvableByFinish: true,
                  closableTasks: [
                    { taskId: 't-02', by: 'decision' },
                    { taskId: TASK, by: 'decision' },
                  ],
                },
                backToBreakdown,
              ],
            },
          },
        }}
        headingId="now"
        links={{ tasks: vi.fn() }}
        artifactOptions={[]}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Finish step' }));
    fireEvent.click(screen.getByRole('radio', { name: /^Accepted/ }));

    expect(document.querySelector('[data-finish-tasks-open]')?.textContent).toBe(
      `This result completes the specification, so every task must be done or cancelled. Still open: t-02 can start or continue, ${TASK} waits for other tasks. Cancel t-02, ${TASK} in Tasks first.`,
    );
    expect(finishButton().disabled).toBe(true);
  });

  it('leads from a completion refused over open notes to the Notes page', () => {
    renderWith(<WorkflowRefusalAlert error={refusal('WORKFLOW_NOTES_OPEN', 409)} specId={SPEC} />);

    expect(screen.getByRole('alert').textContent).toContain(
      'The specification cannot complete while notes are open and unaccounted for.',
    );
    expect(screen.getByRole('link', { name: 'Review' }).getAttribute('href')).toBe(
      `/specs/${SPEC}/notes?collection=current`,
    );
  });

  it('explains a finish the Engine refused because Tasks are open', async () => {
    const finish = vi.fn(() =>
      Promise.reject(
        refusal('WORKFLOW_TASKS_OPEN', 409, {
          openTasks: [{ taskId: 't-02', cause: 'broken' }],
        }),
      ),
    );
    const projection = specificationWorkflowProjection('tasks-open');
    const {
      unavailable: _unavailable,
      openTasks: _open,
      ...transition
    } = projection.actions.finish!.transitions[0]!;
    renderWith(
      <WorkflowNow
        subject={{ specId: SPEC }}
        projection={{
          ...projection,
          actions: {
            ...projection.actions,
            finish: {
              ...projection.actions.finish!,
              // The projection was read before the Task broke.
              transitions: [transition],
            },
          },
        }}
        headingId="now"
        links={{}}
        artifactOptions={[]}
      />,
      { execution: fakeExecutionApi({ finish }) },
    );
    fireEvent.click(screen.getByRole('button', { name: 'Finish step' }));
    fireEvent.click(screen.getByRole('radio', { name: /^Accepted/ }));
    fireEvent.click(finishButton());

    expect((await screen.findByRole('alert')).textContent).toBe(
      'The specification cannot complete while tasks are open: t-02 is broken. Finish or cancel them first.',
    );
  });

  it('names the kept draft that still needs an unticked one when the Engine refuses the finish', async () => {
    const finish = vi.fn(() =>
      Promise.reject(
        refusal('WORKFLOW_INPUT_INVALID', 422, {
          draftConflicts: [{ kept: 't-09', dependsOnCancelled: 't-08' }],
        }),
      ),
    );
    renderWith(<TaskNowHarness />, {
      execution: fakeExecutionApi({ finish }),
      taskActions: () => Promise.resolve(producingProjection()),
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Finish step' }));
    fireEvent.click(screen.getByRole('radio', { name: /^Approved/ }));
    fireEvent.click(screen.getByRole('checkbox', { name: 't-08 · Audit log' }));
    fireEvent.click(finishButton());

    expect((await screen.findByRole('alert')).textContent).toContain(
      'A draft you keep depends on a draft you unticked. Keep both, or untick both.',
    );
    expect(
      screen.getByText('t-09 still depends on t-08: keep t-08, or untick t-09 too.'),
    ).toBeTruthy();
  });

  it('never hands the focus of a lost finish to the next step’s Start on the Overview', async () => {
    let finished = false;
    const finish = vi.fn(() => {
      finished = true;

      return Promise.reject(
        new ApiError({
          kind: 'timeout',
          operation: 'workflow',
          outcome: 'unknown',
          retryable: false,
        }),
      );
    });
    const review = taskWorkflowProjection('review');
    const ready: WorkflowActionProjection = {
      ...review,
      position: {
        kind: 'ready',
        next: { step: { id: 'rework', title: 'Rework', kind: 'work', purpose: '' }, human: true },
      } as unknown as WorkflowActionProjection['position'],
      actions: { start: { step: 'rework', firstStart: false } },
    };
    function OverviewHarness() {
      const projection = useTaskActions(SPEC, TASK).data;

      return projection ? (
        <WorkflowNow
          subject={{ specId: SPEC, taskId: TASK }}
          projection={projection}
          headingId="now"
          links={{}}
          artifactOptions={[]}
          specification={{ specId: SPEC }}
        />
      ) : null;
    }

    const execution = fakeExecutionApi({ finish });
    renderWith(<OverviewHarness />, {
      execution,
      taskActions: () => Promise.resolve(finished ? ready : review),
    });
    const open = await screen.findByRole('button', { name: 'Finish step' });
    open.focus();
    fireEvent.click(open);
    fireEvent.click(screen.getByRole('radio', { name: /^Approved/ }));
    fireEvent.click(finishButton());

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    const start = await screen.findByRole('button', { name: 'Execute manually' });
    // The button that opened Finish is not the one that now starts the next step: a key press
    // meant for the Finish (Enter, Space) cannot start a step the owner never chose.
    expect(start).not.toBe(open);
    expect(document.activeElement).not.toBe(start);
    expect(execution.start).not.toHaveBeenCalled();
  });

  it('closes after its own finish without saying the step was already finished', async () => {
    let finished = false;
    const finish = vi.fn(() => {
      finished = true;

      return Promise.resolve({
        subject: { kind: 'task' as const, specId: SPEC, taskId: TASK },
        transition: 'approved',
        position: { state: 'terminal' as const, outcome: 'completed' as const },
        continuation: { kind: 'none' as const, reason: 'terminal' as const },
        createdTasks: [],
      });
    });
    renderWith(<TaskNowHarness />, {
      execution: fakeExecutionApi({ finish }),
      taskActions: () => Promise.resolve(taskWorkflowProjection(finished ? 'rework' : 'review')),
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Finish step' }));
    fireEvent.click(screen.getByRole('radio', { name: /^Approved/ }));
    fireEvent.click(finishButton());

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(screen.queryByText(/already finished/)).toBeNull();
  });
});

it('says in Now why the agent Create asked for did not start, and that nothing started', () => {
  renderWith(
    <WorkflowNow
      subject={{ specId: SPEC }}
      projection={{
        ...specificationWorkflowProjection('waiting'),
        firstStepNotStarted: {
          status: 'not-started',
          step: { id: 'requirements', title: 'Gather requirements' },
          code: 'WORKFLOW_AGENT_UNAVAILABLE',
          detail: 'Claude Code is not ready.',
          at: '2026-11-27T11:42:58.000Z',
        },
      }}
      headingId="now"
      links={{}}
      artifactOptions={[]}
    />,
  );

  expect(
    screen.getByText(
      /The agent did not start Gather requirements after the specification was created\. Claude Code is not ready\. Nothing was started\./,
    ),
  ).toBeTruthy();
});

it("says a refused first step's agent reason in its own words, not the Runtime's sentence", () => {
  renderWith(
    <WorkflowNow
      subject={{ specId: SPEC }}
      projection={{
        ...specificationWorkflowProjection('waiting'),
        firstStepNotStarted: {
          status: 'not-started',
          step: { id: 'requirements', title: 'Gather requirements' },
          code: 'WORKFLOW_AGENT_UNAVAILABLE',
          agent: {
            kind: 'unavailable',
            reason: 'agent-limit',
            detail: '3 agents are already working (sessions.maxConcurrentAgents: 3).',
          },
          detail: '3 agents are already working (sessions.maxConcurrentAgents: 3).',
          at: '2026-11-27T11:42:58.000Z',
        },
      }}
      headingId="now"
      links={{}}
      artifactOptions={[]}
    />,
  );

  expect(
    screen.getByText(
      /created\. As many agents as the project allows are working\. Nothing was started\./,
    ),
  ).toBeTruthy();
  expect(screen.queryByText(/maxConcurrentAgents/)).toBeNull();
});
