// @vitest-environment jsdom
import { QueryClientProvider, QueryObserver } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { WorkflowActionProjection, WorkflowOutline } from '@nevo/specflow-contracts/workflow';
import { createSpecFlowQueryClient } from '../../../app/queryClient';
import { LocalizationProvider, createSpecFlowI18n } from '../../../i18n';
import { createSpecFlowAppServices } from '../../../services';
import { TestServicesRouterContext } from '../../../../test-support/app/TestServicesRouterContext';
import { stubLayoutApis } from '../../../../test-support/app/stubLayoutApis';
import { fakeTaskAuthoringApi } from '../authoring/authoring.test-support';
import { specificationActionsKey } from '../read-model/specificationActions';
import type { WorkflowExecutionApi } from './api';
import { SPEC, dominik, taskWorkflowProjection, withExits } from './projections.stories-support';
import { NowBlock } from './NowBlock';
import { WorkflowNow } from './WorkflowNow';
import type { NowLinks } from './StartBlockerLines';
import type { FeedbackRef } from './feedback/feedbackRef';

/** The outline's declared steps, which these cases do not read. */
const NO_STEPS: WorkflowOutline['steps'] = [];

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const never = () => new Promise<never>(() => undefined);

function renderNow(ui: ReactNode, start: WorkflowExecutionApi['start'] = vi.fn(never)) {
  stubLayoutApis();
  const services = createSpecFlowAppServices({
    taskAuthoringApi: fakeTaskAuthoringApi(),
    workflowExecutionApi: {
      start,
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

  const client = createSpecFlowQueryClient();
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>
      <TestServicesRouterContext services={services}>
        <LocalizationProvider instance={createSpecFlowI18n('en')}>{children}</LocalizationProvider>
      </TestServicesRouterContext>
    </QueryClientProvider>
  );

  return { ...render(ui, { wrapper }), client };
}

const outline = (position: number, title: string) => ({
  stepCount: 7,
  steps: NO_STEPS,
  current: { step: 'breakdown', title, position },
  next: { step: 'review', title: 'Review the breakdown', position: position + 1 },
});

/** Step 4 of 7, a step that produces Tasks, with Finish step available. */
function breakdown(attempt = 1): WorkflowActionProjection {
  return withExits({
    subject: { kind: 'specification', specId: SPEC },
    workflow: { workflowId: 'feature', title: 'Feature', version: 1, revision: 'rev-1' },
    position: {
      kind: 'active',
      step: {
        id: 'breakdown',
        title: 'Break the solution down',
        kind: 'work',
        purpose: '',
        produces: 'tasks',
      },
      attempt: { number: attempt, startedAt: new Date().toISOString(), actor: dominik },
    },
    actions: {
      finish: {
        step: 'breakdown',
        attempt,
        transitions: [
          {
            id: 'done',
            label: 'Done',
            target: { kind: 'step', step: 'review' },
            feedback: 'optional',
          },
        ],
      },
    },
    specification: { createTask: { kind: 'allowed' }, taskTypes: [] },
    outline: outline(4, 'Break the solution down'),
  });
}

function OverviewNow({
  projection,
  onNewTask,
  links = {},
}: {
  readonly projection: WorkflowActionProjection;
  readonly onNewTask?: () => void;
  readonly links?: NowLinks;
}) {
  return (
    <WorkflowNow
      subject={{ specId: SPEC }}
      projection={projection}
      headingId="now"
      links={links}
      artifactOptions={[]}
      specification={{ specId: SPEC, ...(onNewTask ? { onNewTask } : {}) }}
    />
  );
}

describe('the Specification Now block', () => {
  const changesRequested = (feedback: string): WorkflowActionProjection => ({
    ...breakdown(2),
    handoff: {
      kind: 'transition',
      from: { step: 'review', attempt: 1, title: 'Review the breakdown', actor: dominik },
      transition: 'changes-requested',
      label: 'Changes requested',
      result: 'fail',
      verdict: 'returns',
      feedback,
      artifacts: [],
    },
  });
  const findings =
    'Two findings need changes: the detached HEAD case and the skill hold.\n\n' +
    '1. CONFLICT, detached HEAD: the edge case says install writes and notes it did not commit.';

  it('says a review requested changes and opens its feedback in the Feedback view', () => {
    const refs: FeedbackRef[] = [];
    renderNow(
      <OverviewNow
        projection={changesRequested(findings)}
        links={{ feedback: (ref) => refs.push(ref) }}
      />,
    );

    const handoff = document.querySelector<HTMLElement>('[data-now-handoff]')!;
    expect(handoff.dataset.handoffTone).toBe('blocking');
    expect(within(handoff).getByText('Changes requested')).toBeTruthy();
    // No preview in place: one way to the whole feedback.
    expect(within(handoff).queryByText(/Two findings need changes/)).toBeNull();
    expect(
      within(handoff).queryByRole('button', { name: /Show feedback|Open full feedback/ }),
    ).toBeNull();
    fireEvent.click(within(handoff).getByRole('button', { name: 'View feedback' }));
    expect(refs).toEqual([{ step: 'review', attempt: 1 }]);
  });

  it('names a return by when it happened, and has no View feedback without feedback', () => {
    const refs: FeedbackRef[] = [];
    const { unmount } = renderNow(
      <OverviewNow
        projection={{
          ...breakdown(2),
          handoff: { kind: 'return', at: '2026-11-14T10:00:00Z', feedback: findings },
        }}
        links={{ feedback: (ref) => refs.push(ref) }}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'View feedback' }));
    expect(refs).toEqual([{ returnedAt: '2026-11-14T10:00:00Z' }]);
    unmount();

    renderNow(
      <OverviewNow
        projection={{ ...breakdown(2), handoff: { kind: 'return', at: '2026-11-14T10:00:00Z' } }}
        links={{ feedback: (ref) => refs.push(ref) }}
      />,
    );
    expect(screen.queryByRole('button', { name: 'View feedback' })).toBeNull();
  });

  it('says the last hand-off line by line: the step, who and when', () => {
    renderNow(
      <OverviewNow
        projection={{
          ...breakdown(),
          handoff: {
            kind: 'transition',
            from: { step: 'design', attempt: 1, title: 'Design the solution' },
            transition: 'done',
            label: 'Solution designed',
            result: 'done',
            feedback: 'Covers every acceptance criterion.',
            artifacts: [],
          },
        }}
        links={{ feedback: () => undefined }}
      />,
    );

    const handoff = document.querySelector<HTMLElement>('[data-now-handoff]')!;
    expect(handoff.dataset.handoffTone).toBe('done');
    expect(within(handoff).getByText('Solution designed')).toBeTruthy();
    expect(within(handoff).getByText('Design the solution')).toBeTruthy();
    expect(within(handoff).queryByText('Covers every acceptance criterion.')).toBeNull();
    expect(within(handoff).getByRole('button', { name: 'View feedback' })).toBeTruthy();
  });

  it('is a card that becomes a flush band below a 40rem page (a container query)', () => {
    renderNow(<OverviewNow projection={breakdown()} />);

    const region = screen.getByRole('region', { name: 'Now' });
    expect(region.getAttribute('data-accent-bleed')).toBe('narrow');
    expect(region.className).toContain('@max-[40rem]/app-content:');
  });

  it('places the step on its track, named once, with no step id, revision or first attempt', () => {
    renderNow(<OverviewNow projection={breakdown()} />);

    const track = screen.getByRole('img', { name: 'Step 4 of 7: Break the solution down' });
    expect(track.getAttribute('data-progress-representation')).toBe('position');
    // The position beside the step's title; the next step is its tooltip.
    const label = screen.getByText('Step 4 of 7');
    expect(label.getAttribute('aria-hidden')).toBe('true');
    expect(label.getAttribute('title')).toBe('Step 4 of 7 · next: Review the breakdown');

    const region = screen.getByRole('region', { name: 'Now' });
    expect(within(region).getByText(/^In progress since .+ · started by /)).toBeTruthy();
    expect(region.textContent).not.toMatch(/Attempt|rev 1/);
    // The step id is in the Workflow inspector only.
    expect(within(region).queryByText(/^breakdown$/)).toBeNull();
    expect(region.querySelector('.font-mono')).toBeNull();
  });

  it('has no "Done when" at all for a step without document gates (shipped workflows)', () => {
    renderNow(<OverviewNow projection={breakdown()} />);

    const region = screen.getByRole('region', { name: 'Now' });
    expect(region.querySelector('[data-now-done-when]')).toBeNull();
    expect(within(region).queryByText(/Done (with .+ )?when/)).toBeNull();
    expect(within(region).queryByText(/needed to (finish|start)/i)).toBeNull();
  });

  it('says in one sentence who does the step now and what is expected of the owner', () => {
    const you = { class: 'human', details: { actorId: 'runtime:trusted-local', trust: 'local' } };
    const owned = breakdown(3);
    const taken = {
      ...owned,
      position: {
        ...owned.position,
        attempt: {
          number: 3,
          startedAt: new Date().toISOString(),
          actor: you,
          takenOverFrom: { attempt: 2 },
        },
      },
    } as WorkflowActionProjection;
    const view = renderNow(<OverviewNow projection={taken} />);

    expect(screen.getByText(/^You took this step over from the agent.*finish it\.$/)).toBeTruthy();
    view.unmount();

    // Hand to agent is offered: the line says so, and why it cannot run now when it cannot.
    const handable = {
      ...taken,
      actions: {
        ...taken.actions,
        handToAgent: {
          step: 'breakdown',
          attempt: 3,
          agent: { kind: 'unavailable', reason: 'provider-not-chosen' },
        },
      },
    } as WorkflowActionProjection;
    const handView = renderNow(<OverviewNow projection={handable} />);
    expect(screen.getByText(/or hand it back to the agent in a new attempt\./)).toBeTruthy();
    expect(screen.getByText(/Hand to agent cannot run now: No agent is chosen for/)).toBeTruthy();
    handView.unmount();

    // The compact Now (the Task's heading names the step) has no who-acts line, but still says why
    // Hand to agent cannot run, before the click.
    const compactView = renderNow(
      <WorkflowNow
        subject={{ specId: SPEC }}
        projection={handable}
        headingId="now"
        links={{}}
        artifactOptions={[]}
        stepHeading={{ count: '2 / 3' }}
      />,
    );
    expect(screen.queryByText(/or hand it back to the agent/)).toBeNull();
    expect(screen.getByText(/^Hand to agent cannot run now: No agent is chosen for/)).toBeTruthy();
    compactView.unmount();

    renderNow(<OverviewNow projection={breakdown(2)} />);
    expect(screen.getByText('dominik is doing this step; you can follow it here.')).toBeTruthy();
  });

  it('names the attempt from the second one on', () => {
    renderNow(<OverviewNow projection={breakdown(2)} />);

    expect(screen.getByText(/^Attempt 2 · in progress since /)).toBeTruthy();
  });

  it('offers New task beside Finish step at a step that produces Tasks, as the one secondary', () => {
    const onNewTask = vi.fn();
    renderNow(<OverviewNow projection={breakdown()} onNewTask={onNewTask} />);

    const actions = document.querySelector<HTMLElement>('[data-slot="workflow-actions"]')!;
    expect(
      within(actions)
        .getAllByRole('button')
        .map((button) => button.textContent),
    ).toEqual(['Finish step', 'New task']);
    fireEvent.click(within(actions).getByRole('button', { name: 'New task' }));
    expect(onNewTask).toHaveBeenCalledOnce();
  });

  it('makes New task the only action when Finish step is not available', () => {
    const projection = breakdown();
    const done = projection.actions.finish!.transitions[0]!;
    const onNewTask = vi.fn();
    renderNow(
      <OverviewNow
        projection={{
          ...projection,
          actions: {
            finish: {
              ...projection.actions.finish!,
              transitions: [
                {
                  ...done,
                  unavailable: 'tasks-open',
                  openTasks: [{ taskId: 't-02', cause: 'active' }],
                },
              ],
            },
          },
        }}
        onNewTask={onNewTask}
      />,
    );

    const actions = document.querySelector<HTMLElement>('[data-slot="workflow-actions"]')!;
    expect(
      within(actions)
        .getAllByRole('button')
        .map((button) => button.textContent),
    ).toEqual(['New task']);
    fireEvent.click(within(actions).getByRole('button', { name: 'New task' }));
    expect(onNewTask).toHaveBeenCalledOnce();
  });

  it('keeps New task one tap away beside an unmet gate action and Finish step', () => {
    const projection = breakdown();
    const done = projection.actions.finish!.transitions[0]!;
    const gate = {
      id: 'breakdown-plan',
      type: 'document' as const,
      label: 'plan.md has a Tasks section',
      labelDeclared: true,
      documentType: 'plan',
      requiredSections: ['Tasks'],
      scope: { kind: 'specification' as const, specId: SPEC },
      status: 'unsatisfied' as const,
      reason: 'sections-missing' as const,
      missingSections: ['Tasks'],
      documentId: 'plan',
    };
    renderNow(
      <WorkflowNow
        subject={{ specId: SPEC }}
        projection={{
          ...projection,
          actions: {
            finish: {
              ...projection.actions.finish!,
              transitions: [{ ...done, unavailable: 'gate-unsatisfied', gates: [gate] }],
            },
          },
        }}
        headingId="now"
        links={{}}
        artifactOptions={[]}
        gateAction={() => ({ label: 'Open plan.md', onSelect: vi.fn() })}
        specification={{ specId: SPEC, onNewTask: vi.fn() }}
      />,
    );

    const actions = document.querySelector<HTMLElement>('[data-slot="workflow-actions"]')!;
    expect(
      within(actions)
        .getAllByRole('button')
        .map((button) => button.textContent),
    ).toEqual(['Open plan.md', 'Finish step', 'New task']);
  });

  it('offers no New task when a Task may not be created', () => {
    const projection = breakdown();
    renderNow(
      <OverviewNow
        projection={{
          ...projection,
          specification: {
            ...projection.specification!,
            createTask: { kind: 'unavailable', reason: 'task-limit' },
          },
        }}
        onNewTask={vi.fn()}
      />,
    );

    expect(screen.queryByRole('button', { name: 'New task' })).toBeNull();
  });

  it('shows the start as pending until the new position is read, never a stale "Ready to start"', async () => {
    const projection: WorkflowActionProjection = {
      ...breakdown(),
      position: {
        kind: 'ready',
        next: {
          step: {
            id: 'breakdown',
            title: 'Break the solution down',
            kind: 'work',
            purpose: '',
          },
        },
      },
      actions: { start: {} },
    } as WorkflowActionProjection;
    renderNow(<OverviewNow projection={projection} />);

    expect(screen.getByText('Ready to start')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Execute manually' }));

    const pending = await screen.findByRole('button', { name: 'Starting…' });
    expect(pending.getAttribute('aria-busy')).toBe('true');
    expect(screen.queryByText('Ready to start')).toBeNull();
  });
});

it('keeps Start pending and its refusal across remounts, scoped to its subject, through refresh', async () => {
  const firstStartPosition = taskWorkflowProjection('first-start').position;
  const projection = {
    ...breakdown(),
    // A real not-started position (with its pin preview), as the contract requires.
    position:
      firstStartPosition.kind === 'not-started'
        ? {
            ...firstStartPosition,
            next: {
              ...firstStartPosition.next,
              agent: { kind: 'unavailable', reason: 'not-an-executor' },
            },
          }
        : firstStartPosition,
    actions: { start: {} },
  } as WorkflowActionProjection;
  let rejectStart!: (error: Error) => void;
  const start = vi.fn<WorkflowExecutionApi['start']>(
    () =>
      new Promise((_resolve, reject) => {
        rejectStart = reject;
      }),
  );
  const view = renderNow(<OverviewNow key="wide" projection={projection} />, start);
  let releaseRefresh!: () => void;
  const refresh = vi.fn(
    () =>
      new Promise<WorkflowActionProjection>((resolve) => {
        releaseRefresh = () => resolve(projection);
      }),
  );
  const queryKey = specificationActionsKey(SPEC);
  view.client.setQueryData(queryKey, projection);
  const observer = new QueryObserver(view.client, {
    queryKey,
    queryFn: refresh,
    staleTime: Infinity,
  });
  const unsubscribe = observer.subscribe(() => undefined);

  try {
    fireEvent.click(screen.getByRole('button', { name: 'Execute manually' }));
    await screen.findByRole('button', { name: 'Starting…' });
    view.rerender(<OverviewNow key="narrow" projection={projection} />);
    const pending = await screen.findByRole('button', { name: 'Starting…' });
    expect(pending.getAttribute('aria-busy')).toBe('true');
    expect((pending as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(pending);
    expect(start).toHaveBeenCalledTimes(1);
    view.rerender(
      <WorkflowNow
        key="other"
        subject={{ specId: 'other-spec' }}
        projection={projection}
        headingId="other-now"
        links={{}}
        artifactOptions={[]}
        specification={{ specId: 'other-spec' }}
      />,
    );
    expect(
      screen.getByRole<HTMLButtonElement>('button', { name: 'Execute manually' }).disabled,
    ).toBe(false);
    view.rerender(<OverviewNow key="wide-again" projection={projection} />);
    await screen.findByRole('button', { name: 'Starting…' });
    act(() => rejectStart(new Error('Controlled refusal')));
    await waitFor(() => expect(refresh).toHaveBeenCalledOnce());
    view.rerender(<OverviewNow key="during-refresh" projection={projection} />);
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Starting…' }).disabled).toBe(
      true,
    );
    act(() => releaseRefresh());
    await waitFor(() =>
      expect(
        screen.getByRole<HTMLButtonElement>('button', { name: 'Execute manually' }).disabled,
      ).toBe(false),
    );
    expect((await screen.findByRole('alert')).textContent).toContain(
      'The workflow did not change. Try again.',
    );
    // A failed result remains legible after the request's original controller has gone away.
    view.rerender(<OverviewNow key="after-refusal" projection={projection} />);
    expect(screen.getByRole('alert').textContent).toContain(
      'The workflow did not change. Try again.',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Execute manually' }));
    await screen.findByRole('button', { name: 'Starting…' });
    expect(screen.queryByRole('alert')).toBeNull();
    expect(start).toHaveBeenCalledTimes(2);
  } finally {
    unsubscribe();
  }
});

describe('the shared Now composition', () => {
  /** A Task that never started, held by two dependencies that are still open. */
  function waitingForDependencies(): WorkflowActionProjection {
    const held = taskWorkflowProjection('on-hold');
    if (held.position.kind !== 'blocked') {
      throw new Error('Expected a blocked position.');
    }

    return {
      ...held,
      position: {
        ...held.position,
        blockers: [{ kind: 'dependencies', waitingFor: ['t-01', 't-02'], unsatisfiable: [] }],
      },
    };
  }

  it('leads with the actionable readiness, the lifecycle position second', () => {
    const dependencies = vi.fn();
    renderNow(
      <NowBlock projection={waitingForDependencies()} headingId="now" links={{ dependencies }} />,
    );
    const now = screen.getByRole('region', { name: 'Now' });

    const lead = within(now).getByText('Waiting for dependencies');
    expect(lead.closest('p')?.className).toContain('text-status-attention');
    expect(within(now).getByText('Not started · First step · Design')).toBeTruthy();
    expect(within(now).getByText('2 dependencies remaining')).toBeTruthy();
    // Said once: no second "Waiting for 2 dependencies" blocker line.
    expect(within(now).queryByText(/Waiting for 2 dependencies/)).toBeNull();
    fireEvent.click(within(now).getByRole('button', { name: 'View dependencies' }));
    expect(dependencies).toHaveBeenCalledOnce();
  });

  it('keeps the hold first when the Task is on hold, whatever else holds it', () => {
    renderNow(
      <NowBlock
        projection={waitingForDependencies()}
        headingId="now"
        links={{}}
        hold={{ reason: 'Paused by the owner.' }}
      />,
    );

    expect(screen.getByText('On hold')).toBeTruthy();
    expect(screen.queryByText('Waiting for dependencies')).toBeNull();
  });

  it('names the agent that holds the step and opens its Session from the executor row', () => {
    const projection = breakdown();
    if (projection.position.kind !== 'active') {
      throw new Error('Expected an active position.');
    }

    const held: WorkflowActionProjection = {
      ...projection,
      position: {
        ...projection.position,
        attempt: {
          ...projection.position.attempt,
          actor: {
            class: 'agent',
            details: {
              provider: 'claude',
              providerTitle: 'Claude Code',
              model: 'claude-opus-5-5',
              modelTitle: 'Opus 5.5',
              sessionId: 'session-7',
            },
          },
        },
      },
    };
    renderNow(<NowBlock projection={held} headingId="now" links={{}} />);
    const executor = document.querySelector<HTMLElement>('[data-now-executor]')!;

    // The tool names who works; the model is the Session's detail (owner, 2026-12-11).
    // The Specification NOW's agent-work row (owner, 2026-12-11): the state in the active tone,
    // then `tool · time`.
    expect(executor.querySelector('[data-now-row-state="info"]')?.textContent).toBe(
      'Agent working',
    );
    expect(executor.textContent).toMatch(/Claude Code · \d+ (min|hr|day)/);
    expect(executor.textContent).not.toContain('Opus 5.5');
    expect(screen.getByText('Agent working · Break the solution down')).toBeTruthy();
    expect(document.querySelector('[data-now-active]')).not.toBeNull();
    expect(within(executor).getByRole('button', { name: 'Open session' })).toBeTruthy();
    // The executor replaces the quiet "started by" line: the agent is named once.
    expect(screen.queryByText(/started by/)).toBeNull();
  });
});
