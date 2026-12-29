// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LocalizationProvider, createSpecFlowI18n } from '../../../i18n';
import { controlCenterTaskList } from '../overview/controlCenter.stories-support';
import { validateTasksSearch } from '../routes';
import { TasksPage, type TasksPageProps } from './TasksPage';
import { taskListViewOf, taskRowViewOf } from './taskListModel';
import { taskRowLines } from './taskRowLine';

afterEach(cleanup);
// jsdom has no layout: arriving at a group scrolls its heading into view.
Element.prototype.scrollIntoView = () => undefined;

function renderPage(props: Partial<TasksPageProps> = {}) {
  const onClearFilter = vi.fn();
  const view = render(
    <LocalizationProvider instance={createSpecFlowI18n('en')}>
      <TasksPage
        state={{ status: 'ready', view: taskListViewOf(controlCenterTaskList('waiting')) }}
        blocking={false}
        fullTaskHref={(taskId) => `/specs/sso/tasks/${taskId}`}
        onOpenTask={vi.fn()}
        onClearFilter={onClearFilter}
        {...props}
      />
    </LocalizationProvider>,
  );

  return { ...view, onClearFilter };
}

const row = (container: HTMLElement, taskId: string) =>
  container.querySelector<HTMLElement>(`[data-row-task="${taskId}"]`);

describe('Tasks page', () => {
  it('renders the configured grouping as delivered, with the reason on flagged rows only', () => {
    const { container } = renderPage();

    expect(
      [...container.querySelectorAll('[data-task-group]')].map((group) =>
        group.getAttribute('data-task-group'),
      ),
    ).toEqual([
      'needs-approval',
      'in-progress',
      'cannot-start',
      'waiting',
      'on-hold',
      'done',
      'cancelled',
    ]);
    expect(row(container, 'T-07')?.textContent).toContain(
      'Requires attention · Cannot start: its context entry requirements.md › Rate limits no longer exists',
    );
    // A draft is neutral (approving it is an action, not attention) and never repeats its group
    // ("Needs approval"); waiting names its dependency.
    expect(row(container, 'T-04')?.dataset.taskAttention).toBeUndefined();
    expect(row(container, 'T-04')?.textContent).not.toContain('needs approval');
    expect(row(container, 'T-03')?.textContent).toContain(
      'Waiting for Token exchange endpoint and session cookie',
    );
    // The progress is the shared TaskProgress bar without the cancelled Task; Done and Cancelled are
    // collapsed by their configuration (the default).
    expect(screen.getByText('1 of 6 tasks done')).not.toBeNull();
    expect(screen.getByText('1 in progress · 1 on hold')).not.toBeNull();
    expect(container.querySelector('[data-progress-representation="distribution"]')).not.toBeNull();
    // No duplicate "Tasks" heading inside the page (SpecificationAggregatePage owns the h1).
    expect(screen.queryByRole('heading', { name: 'Tasks' })).toBeNull();
    expect(row(container, 'T-01')).toBeNull();
    expect(row(container, 'T-06')).toBeNull();
    expect(screen.queryByRole('checkbox')).toBeNull();
  });

  it('names a row by its key and type, and says only what its group does not', () => {
    const { container } = renderPage();
    const status = (taskId: string) =>
      row(container, taskId)!.querySelector<HTMLElement>('[data-task-status-cell]')!;

    expect(row(container, 'T-05')!.querySelector('[data-task-identity]')?.textContent).toBe(
      'T-05 · Backend',
    );
    // On hold: the group says it; the reason verbatim is the supporting line.
    expect(status('T-05').textContent).toBe(
      'Waiting for the retention policy from the security team.',
    );
    // A flagged row: the overlay, never the group's state again.
    expect(status('T-07').textContent).toMatch(/^Requires attention · Cannot start/);
    expect(row(container, 'T-07')?.dataset.taskAttention).toBe('true');
  });

  it('says where an In progress Task’s started work is, in place of its kind', () => {
    const stepTitleOf = (_type: string | undefined, step: string) =>
      step === 'implement' ? 'Implementation' : undefined;
    const identity = (container: HTMLElement) =>
      row(container, 'T-02')!.querySelector('[data-task-identity]')?.textContent;
    // Its next step ready, no open attempt: ready to continue.
    const ready = renderPage({ stepTitleOf });
    expect(identity(ready.container)).toBe('T-02 · Implementation · Ready to continue');
    cleanup();
    // Its agent running: the open attempt's state, never the kind.
    const running = renderPage({
      stepTitleOf,
      workOf: (taskId) => (taskId === 'T-02' ? { state: 'working' } : undefined),
    });
    expect(identity(running.container)).toBe('T-02 · Implementation · Agent working');
    // A Task that has not started keeps its kind.
    expect(row(running.container, 'T-05')!.querySelector('[data-task-identity]')?.textContent).toBe(
      'T-05 · Backend',
    );
  });

  it('says a result to decide again once, in the reader’s language', () => {
    const task = controlCenterTaskList('waiting')
      .groups.flatMap((group) => group.tasks)
      .find(({ id }) => id === 'T-02')!;
    const row = taskRowViewOf({
      ...task,
      attention: {
        subject: { kind: 'task', specId: 'spec', taskId: task.id },
        reason: 'awaiting-confirmation',
        actor: 'owner',
        action: 'confirm-result',
        message: 'Your Confirm of the agent’s result of Implement was not applied: Changed.',
        answer: 'needs-review',
      },
    });
    const { t } = createSpecFlowI18n('pl');

    // The row's state says it; without the open attempts the overlay does, never the Engine's text.
    expect(
      taskRowLines(row, t, undefined, undefined, false, { state: 'awaiting-confirmation' }).overlay,
    ).toBeUndefined();
    expect(taskRowLines(row, t).overlay?.text).toBe('Wymaga uwagi · Zdecyduj ponownie');
  });

  it('words findings that repeat as the Overview does, in the reader’s language', () => {
    const [task] = controlCenterTaskList('waiting').groups.flatMap((group) => group.tasks);
    const row = taskRowViewOf({
      ...task!,
      attention: {
        subject: { kind: 'task', specId: 'spec', taskId: task!.id },
        reason: 'findings-repeat',
        actor: 'owner',
        action: 'review-findings',
        message: '"review" sent the work back 3 times.',
        findingSignals: [
          { kind: 'returned-repeatedly', step: 'review', findings: ['F1', 'F2'], rounds: 3 },
        ],
      },
    });

    expect(taskRowLines(row, createSpecFlowI18n('pl').t).overlay?.text).toBe(
      'Wymaga uwagi · Zadanie zwrócono 3 razy. 2 uwagi pozostają nierozwiązane mimo zgłoszonych poprawek.',
    );
  });

  it('renders the attention the Runtime puts on the row, never the response list', () => {
    const response = controlCenterTaskList('waiting');
    const escalation = {
      subject: { kind: 'specification' as const, specId: response.specId },
      reason: 'task-escalated' as const,
      actor: 'owner' as const,
      action: 'return-to-step' as const,
      message: 'T-05 escalated.',
      taskIds: ['T-05'],
    };
    const view = taskListViewOf({
      ...response,
      // The response list names T-03 too: the row (resolved by the Runtime) is the one source.
      attention: [...response.attention, { ...escalation, taskIds: ['T-03'] }],
      groups: response.groups.map((group) => ({
        ...group,
        tasks: group.tasks.map((task) =>
          task.id === 'T-05' ? { ...task, attention: escalation } : task,
        ),
      })),
    });
    const { container } = renderPage({ state: { status: 'ready', view } });

    expect(row(container, 'T-05')?.dataset.taskAttention).toBe('true');
    expect(row(container, 'T-05')?.textContent).toContain(
      'Requires attention · escalated to the specification: Waiting for the retention policy',
    );
    expect(row(container, 'T-03')?.dataset.taskAttention).toBeUndefined();
  });

  it('says what a broken row cannot do once, without a bare Requires attention line', () => {
    const { container } = renderPage({
      state: { status: 'ready', view: taskListViewOf(controlCenterTaskList('blocked')) },
    });
    const broken = row(container, 'T-07')!;

    expect(broken.dataset.taskAttention).toBe('true');
    expect(broken.querySelector('[data-task-status-cell]')?.textContent).toBe(
      'Cannot start · files broken',
    );
  });

  it('lists one group with a clearable group filter (the Overview "N more")', () => {
    const { container, onClearFilter } = renderPage({
      group: 'cancelled',
      state: {
        status: 'ready',
        view: taskListViewOf(controlCenterTaskList('waiting', { group: 'cancelled' })),
      },
    });
    const chip = container.querySelector<HTMLElement>('[data-group-filter="cancelled"]')!;

    // Collapsed by its configuration, listed by the filter: rows only, no group header to toggle.
    expect(row(container, 'T-06')).not.toBeNull();
    expect(container.querySelectorAll('[data-row-task]')).toHaveLength(1);
    expect(container.querySelector('[data-group-header]')).toBeNull();
    // The chip names the group; the section count is the one count.
    expect(chip.textContent).toBe('Cancelled');
    expect(screen.getByText('1 of 7 shown')).not.toBeNull();
    expect(document.activeElement).toBe(document.body);
    fireEvent.click(within(chip).getByRole('button', { name: 'Clear filter: Cancelled' }));
    expect(onClearFilter).toHaveBeenCalledTimes(1);
  });

  it('keeps the hold reason of a held row under its Requires attention overlay', () => {
    const response = controlCenterTaskList('waiting');
    const held = {
      subject: { kind: 'task' as const, specId: response.specId, taskId: 'T-05' },
      reason: 'on-hold-blocking' as const,
      actor: 'owner' as const,
      action: 'resume-task' as const,
      message: 'T-05 holds up T-03.',
      blocks: { taskIds: ['T-03'] },
    };
    const view = taskListViewOf({
      ...response,
      groups: response.groups.map((group) => ({
        ...group,
        tasks: group.tasks.map((task) =>
          task.id === 'T-05' ? { ...task, attention: held } : task,
        ),
      })),
    });
    const { container } = renderPage({ state: { status: 'ready', view } });
    const cell = row(container, 'T-05')!.querySelector('[data-task-status-cell]')!;

    expect(cell.querySelector('[data-task-overlay]')?.textContent).toBe(
      'Requires attention · holds up Sign-in button and provider redirect',
    );
    expect(cell.querySelector('[data-collection-supporting]')?.textContent).toBe(
      'Waiting for the retention policy from the security team.',
    );
  });

  it('shows the blocking filter with its count and clears it', () => {
    const { container, onClearFilter } = renderPage({
      blocking: true,
      state: {
        status: 'ready',
        view: taskListViewOf(controlCenterTaskList('stuck', { blocking: 'specification' })),
      },
    });
    const bar = container.querySelector<HTMLElement>('[data-blocking-filter]')!;

    expect(bar.textContent).toContain('Blocking specification · 2 tasks');
    expect(screen.getByText('2 of 7 shown')).not.toBeNull();
    expect(row(container, 'T-04')?.textContent).toContain(
      'Requires attention · the specification cannot continue until it moves',
    );
    fireEvent.click(
      within(bar).getByRole('button', { name: 'Clear filter: blocking specification' }),
    );
    expect(onClearFilter).toHaveBeenCalledTimes(1);
  });

  it('counts the rows on screen under a filter, the chip keeps the Runtime count', () => {
    const view = taskListViewOf(controlCenterTaskList('stuck', { blocking: 'specification' }));
    const { container } = renderPage({
      blocking: true,
      // The Runtime counts a blocking Task the list holds no row for (for example a broken one).
      state: { status: 'ready', view: { ...view, filter: { ...view.filter!, matched: 3 } } },
    });

    expect(container.querySelectorAll('[data-row-task]')).toHaveLength(2);
    expect(screen.getByText('2 of 7 shown')).not.toBeNull();
    expect(container.querySelector('[data-blocking-filter]')?.textContent).toContain(
      'Blocking specification · 3 tasks',
    );
  });

  it('counts the rows the search leaves, under a filter or without one', () => {
    const { container } = renderPage({
      blocking: true,
      state: {
        status: 'ready',
        view: taskListViewOf(controlCenterTaskList('stuck', { blocking: 'specification' })),
      },
    });
    const search = screen.getByRole('textbox', { name: 'Filter tasks' });

    fireEvent.change(search, { target: { value: 'audit' } });
    expect(container.querySelectorAll('[data-row-task]')).toHaveLength(1);
    expect(screen.getByText('1 of 7 shown')).not.toBeNull();
    // The chip keeps the filter's own count.
    expect(container.querySelector('[data-blocking-filter]')?.textContent).toContain(
      'Blocking specification · 2 tasks',
    );
    fireEvent.change(search, { target: { value: 'nothing like this' } });
    expect(screen.getByText('0 of 7 shown')).not.toBeNull();
    expect(screen.getByText('No task matches the filter.')).not.toBeNull();

    cleanup();
    renderPage();
    fireEvent.change(screen.getByRole('textbox', { name: 'Filter tasks' }), {
      target: { value: 'sign-in' },
    });
    expect(screen.getByText('2 of 7 shown')).not.toBeNull();
  });

  it('opens the groups a search matches in, then restores the collapse once it is cleared', () => {
    const { container } = renderPage();
    const search = screen.getByRole('textbox', { name: 'Filter tasks' });
    // Done and Cancelled are collapsed by their configuration.
    expect(row(container, 'T-01')).toBeNull();
    expect(row(container, 'T-06')).toBeNull();

    fireEvent.change(search, { target: { value: 'saml' } });
    expect(row(container, 'T-06')).not.toBeNull();
    const toggle = screen.getByRole('button', {
      name: 'Cancelled section expanded while search is active',
    });
    expect(toggle.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(toggle);
    expect(row(container, 'T-06')).not.toBeNull();
    fireEvent.change(search, { target: { value: 'identity provider' } });
    expect(row(container, 'T-01')).not.toBeNull();

    fireEvent.change(search, { target: { value: '' } });
    expect(row(container, 'T-01')).toBeNull();
    expect(row(container, 'T-06')).toBeNull();
    expect(screen.getByRole('button', { name: 'Expand Cancelled section' })).not.toBeNull();
  });

  it('holds the empty state and New task of a Specification without Tasks', () => {
    const onNewTask = vi.fn();
    renderPage({
      state: { status: 'ready', view: taskListViewOf(controlCenterTaskList('empty')) },
      onNewTask,
    });

    expect(screen.getByText('No tasks yet')).not.toBeNull();
    // Nothing to search yet.
    expect(screen.queryByRole('textbox', { name: 'Filter tasks' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'New task' }));
    expect(onNewTask).toHaveBeenCalledTimes(1);
  });

  it('names the producing step and keeps the New task hint when both apply', () => {
    renderPage({
      state: { status: 'ready', view: taskListViewOf(controlCenterTaskList('empty')) },
      onNewTask: vi.fn(),
      empty: {
        title: 'No tasks yet',
        line: 'The "Plan" step (2 of 3) creates the tasks.',
        ended: false,
      },
    });

    expect(screen.getByText('No tasks yet')).not.toBeNull();
    expect(
      screen.getByText(
        'The "Plan" step (2 of 3) creates the tasks. You can also create them now with New task.',
      ),
    ).not.toBeNull();
  });

  it('promises no tasks once the workflow ended', () => {
    renderPage({
      state: { status: 'ready', view: taskListViewOf(controlCenterTaskList('empty')) },
      empty: { title: 'No tasks were created', ended: true },
    });

    expect(screen.getByText('No tasks were created')).not.toBeNull();
    expect(screen.queryByText(/yet|appear here once/)).toBeNull();
    expect(screen.queryByRole('textbox', { name: 'Filter tasks' })).toBeNull();
  });

  it('says so when nothing blocks the Specification any more', () => {
    renderPage({
      blocking: true,
      state: {
        status: 'ready',
        view: taskListViewOf(controlCenterTaskList('waiting', { blocking: 'specification' })),
      },
    });

    expect(screen.getByText('Nothing blocks the specification now')).not.toBeNull();
  });

  it('validates its search: one filter (blocking wins), anything else is the default', () => {
    expect(validateTasksSearch({ group: 'on-hold' })).toEqual({
      collection: 'current',
      group: 'on-hold',
    });
    expect(validateTasksSearch({ blocking: 'specification', group: 'on-hold' })).toEqual({
      collection: 'current',
      blocking: 'specification',
    });
    expect(validateTasksSearch({ blocking: 'T-04,T-05', group: '../x' })).toEqual({
      collection: 'current',
    });
  });

  it('shows no progress when all tasks are cancelled', () => {
    const view = taskListViewOf(controlCenterTaskList('waiting'));
    const cancelledOnly = {
      ...view,
      groups: view.groups.filter((group) => group.id === 'cancelled'),
      progress: { total: 0, completed: 0, cancelled: 1 },
    };
    const { container } = renderPage({ state: { status: 'ready', view: cancelledOnly } });

    expect(screen.queryByText('0 of 0 tasks done')).toBeNull();
    expect(container.querySelector('[data-now-tasks-progress]')).toBeNull();
    expect(screen.getByRole('button', { name: 'Expand Cancelled section' })).not.toBeNull();
  });

  it('keeps the specification-wide progress bar unchanged while filtering or searching', () => {
    const full = taskListViewOf(controlCenterTaskList('waiting'));
    const filtered = {
      ...full,
      groups: full.groups.filter((group) => group.id === 'on-hold'),
      filter: { blocking: 'specification' as const, matched: 1, total: 7 },
    };
    renderPage({
      blocking: true,
      inProgress: 1,
      ready: 0,
      state: { status: 'ready', view: filtered },
    });

    expect(screen.getByText('1 of 6 tasks done')).not.toBeNull();
    expect(screen.getByText('1 in progress · 1 on hold')).not.toBeNull();
    expect(screen.getByText('1 of 7 shown')).not.toBeNull();

    fireEvent.change(screen.getByRole('textbox', { name: 'Filter tasks' }), {
      target: { value: 'non-existent' },
    });
    expect(screen.getByText('1 of 6 tasks done')).not.toBeNull();
    expect(screen.getByText('1 in progress · 1 on hold')).not.toBeNull();
    expect(screen.getByText('0 of 7 shown')).not.toBeNull();
  });

  it('falls back gracefully when workspace taskOverview counts are unavailable', () => {
    const full = taskListViewOf(controlCenterTaskList('waiting'));
    const filtered = {
      ...full,
      groups: full.groups.filter((group) => group.id === 'on-hold'),
      filter: { blocking: 'specification' as const, matched: 1, total: 7 },
    };

    // Unfiltered without explicit inProgress/ready props derives counts from view.groups.
    const { rerender, container } = renderPage({
      state: { status: 'ready', view: full },
    });
    expect(screen.getByText('1 of 6 tasks done')).not.toBeNull();
    expect(screen.getByText('1 in progress · 1 on hold')).not.toBeNull();

    // Filtered without workspace counts still keeps the specification progress bar from view.progress.
    rerender(
      <LocalizationProvider instance={createSpecFlowI18n('en')}>
        <TasksPage
          state={{ status: 'ready', view: filtered }}
          blocking
          fullTaskHref={(taskId) => `/specs/sso/tasks/${taskId}`}
          onOpenTask={vi.fn()}
          onClearFilter={vi.fn()}
        />
      </LocalizationProvider>,
    );
    expect(screen.getByText('1 of 6 tasks done')).not.toBeNull();
    expect(screen.getByText('1 on hold')).not.toBeNull();
    expect(container.querySelector('[data-progress-representation="distribution"]')).not.toBeNull();
  });

  it.each([
    ['working', 'Agent working'],
    ['stopped', 'Agent stopped'],
    ['outcome-unknown', 'Agent status unknown'],
  ] as const)('renders activeWorks state %s in TaskRow', (workState, expectedLabel) => {
    const view = taskListViewOf(controlCenterTaskList('waiting'));
    const workOf = (taskId: string) => (taskId === 'T-02' ? { state: workState } : undefined);
    const { container } = renderPage({
      state: { status: 'ready', view },
      workOf,
    });

    const t02 = row(container, 'T-02');
    expect(t02?.textContent).toContain(expectedLabel);
    expect(t02?.querySelector('[data-task-work-state]')).not.toBeNull();
  });

  it('names the state of automation on its button and the Tasks it starts', () => {
    const onOpen = vi.fn();
    const { container } = renderPage({
      automation: { label: 'Automation is on…', onOpen },
      queued: new Set(['T-02']),
    });
    fireEvent.click(screen.getByRole('button', { name: 'Automation is on…' }));

    expect(onOpen).toHaveBeenCalledOnce();
    expect(row(container, 'T-02')?.textContent).toContain('Queued for automation');
    expect(row(container, 'T-03')?.textContent).not.toContain('Queued for automation');
  });
});
