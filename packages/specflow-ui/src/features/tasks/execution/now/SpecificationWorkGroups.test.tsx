// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ActiveWork } from '@nevo/specflow-contracts/specs/workspace';
import { LocalizationProvider, createSpecFlowI18n } from '../../../../i18n';
import type { AttentionItem } from '../../../specs/read-model';
import type { AutomationInNow } from '../automation/AutomationRow';
import { forbiddenAnswer, lostAnswer } from '../agent/checkTurnOutcome.test-support';
import { OutcomeStillUnknown } from '../refusal';
import type { AttentionEntry } from './AttentionWorkRow';
import type { DecisionInNow } from './DecisionRow';
import { needsYouAttention } from './AttentionWorkRow';
import type { NextWork } from './nowModel';
import { NowStaleProvider } from './nowStale';
import { SpecificationWorkGroups } from './SpecificationWorkGroups';
import { RowCommands } from './TaskWorkRow';

/** The row commands' operations, observed (each is the existing operation of the Task). */
const commands = vi.hoisted(() => ({
  stop: vi.fn(),
  checkOutcome: vi.fn(),
  openAgent: vi.fn(),
  openSwitch: vi.fn(),
  resume: vi.fn(),
  startManual: vi.fn(),
  resumeBlocked: new Map<string, { hint: string; held: boolean }>(),
  starting: new Set<string>(),
  checking: new Set<string>(),
  failures: new Map<string, unknown>(),
}));
vi.mock('./useTaskRowCommands', () => ({
  RowMovedOn: class RowMovedOn extends Error {},
  SessionMissing: class SessionMissing extends Error {},
  useTaskRowCommands: () => ({
    stop: { mutate: commands.stop, isPending: false },
    checkOutcome: { mutate: commands.checkOutcome, isPending: false },
    checkingOutcome: (taskId: string) => commands.checking.has(taskId),
    openAgent: { mutate: commands.openAgent, isPending: false },
    openSwitch: { mutate: commands.openSwitch, isPending: false },
    resume: { mutate: commands.resume, isPending: false, variables: undefined },
    startManual: { mutate: commands.startManual, isPending: false, variables: undefined },
    resumeBlockedOf: (work: { readonly taskId: string }) => commands.resumeBlocked.get(work.taskId),
    starting: (taskId: string) => commands.starting.has(taskId),
    failureOf: (taskId: string) => commands.failures.get(taskId),
    dialogs: null,
  }),
}));
vi.mock('../agent/useOpenSession', () => ({ useOpenSession: () => vi.fn() }));
const git = vi.hoisted((): { state: unknown } => ({ state: undefined }));
vi.mock('../../../git/read-model', async (original) => ({
  ...(await original<object>()),
  useCheckoutGitState: () => ({ state: git.state }),
}));
vi.mock('../../../git', async () => ({
  ...(await vi.importActual<object>('../../../git/commit/decisionCommit')),
  CommitPanel: (panel: { open: boolean; defaultMessage: (count: number) => string }) =>
    panel.open ? <output>{panel.defaultMessage(2)}</output> : null,
  GitOperationText: ({ operation }: { readonly operation: { readonly kind: string } }) => (
    <span>{`Operation: ${operation.kind}`}</span>
  ),
}));
vi.mock('../../../../app/useAppServices', () => ({
  useAppServices: () => ({ specificationApi: {} }),
}));
vi.mock('../../../specs/read-model', () => ({
  useSpecificationWorkspace: () => ({ data: undefined }),
}));
vi.mock('../agent/modelTitles', () => ({
  useAgentTitles: () => ({ catalogue: {} }),
}));
vi.mock('../../../sessions', () => ({
  SessionLink: ({ title }: { readonly title: string }) => <span>{title}</span>,
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  commands.starting.clear();
  commands.checking.clear();
  commands.failures.clear();
  git.state = undefined;
});

const work = (
  taskId: string,
  state: ActiveWork['state'],
  fields: Partial<ActiveWork> = {},
): ActiveWork => ({
  taskId,
  taskTitle: `Task ${taskId}`,
  step: { id: 'implement', title: 'Implement' },
  attempt: 1,
  state,
  needsOwner: ['waiting-for-owner', 'awaiting-confirmation', 'stopped', 'outcome-unknown'].includes(
    state,
  ),
  actor:
    state === 'owner-working'
      ? { actorId: 'user:local' }
      : { provider: 'claude', providerTitle: 'Claude Code' },
  activityAt: new Date().toISOString(),
  ...(state === 'owner-working' ? {} : { sessionId: `session-${taskId}` }),
  ...fields,
});

const fresh = (taskId: string): NextWork['rows'][number] => ({
  taskId,
  title: `Task ${taskId}`,
  typeTitle: 'Backend',
  label: { kind: 'fresh' },
  humanOnly: false,
});

const entry = (item: Partial<AttentionItem> & { readonly id: string }, onClick = vi.fn()) =>
  ({
    item: { kind: 'task', title: `Item ${item.id}`, reason: 'Why', actionLabel: '', ...item },
    icon: 'circle-alert',
    action: { label: 'Act', onClick },
    renderKey: item.id,
  }) as AttentionEntry;

function renderGroups(
  props: {
    readonly activeWorks?: readonly ActiveWork[];
    readonly attention?: readonly AttentionEntry[];
    readonly decisions?: readonly DecisionInNow[];
    readonly next?: NextWork | 'failed';
    readonly ownRow?: ReactNode;
    readonly onOpenTask?: (taskId: string, section?: 'now') => void;
    readonly onReviewResult?: (work: ActiveWork) => void;
    readonly automation?: AutomationInNow;
    readonly queued?: ReadonlySet<string>;
    readonly startHeld?: boolean;
    readonly holdUnknown?: boolean;
    readonly automationStarting?: boolean;
    readonly ownStarts?: ReadonlySet<string>;
  },
  stale = false,
) {
  return render(
    <LocalizationProvider instance={createSpecFlowI18n('en')}>
      <NowStaleProvider value={stale}>
        <SpecificationWorkGroups
          specId="spec-1"
          specTitle="Sales report"
          activeWorks={props.activeWorks ?? []}
          attention={props.attention ?? []}
          {...(props.decisions ? { decisions: props.decisions } : {})}
          next={props.next ?? { rows: [], count: 0 }}
          readAt={0}
          {...(props.ownRow ? { ownRow: props.ownRow } : {})}
          fullTaskHref={(taskId) => `/specs/spec-1/tasks/${taskId}`}
          onOpenTask={props.onOpenTask ?? vi.fn()}
          {...(props.onReviewResult ? { onReviewResult: props.onReviewResult } : {})}
          onOpenReadyTasks={vi.fn()}
          startHeld={props.startHeld ?? false}
          automation={props.automation}
          {...(props.holdUnknown ? { holdUnknown: true } : {})}
          {...(props.automationStarting ? { automationStarting: true } : {})}
          {...(props.ownStarts ? { ownStarts: props.ownStarts } : {})}
          {...(props.queued ? { queued: props.queued } : {})}
        />
      </NowStaleProvider>
    </LocalizationProvider>,
  );
}

const disabled = (button: HTMLElement) => (button as HTMLButtonElement).disabled;
const group = (name: string) => screen.queryByRole('group', { name });
const filled = () =>
  screen
    .queryAllByRole('button')
    .filter((button) => button.className.includes('bg-action-primary'));

describe('SpecificationWorkGroups', () => {
  it('renders Needs you, In progress and Next in order, never an empty group', () => {
    const { container } = renderGroups({
      activeWorks: [work('T-1', 'awaiting-confirmation'), work('T-2', 'working')],
      next: { rows: [fresh('T-3')], count: 1 },
    });

    expect(
      [...container.querySelectorAll('[data-now-group]')].map((node) =>
        node.getAttribute('data-now-group'),
      ),
    ).toEqual(['needs-you', 'in-progress', 'next']);
    cleanup();

    renderGroups({ activeWorks: [work('T-2', 'working')] });
    expect(group('Needs you')).toBeNull();
    expect(group('Next')).toBeNull();
    expect(group('In progress')).not.toBeNull();
  });

  it('keeps answered results in progress without a command, and one to decide again for the owner', () => {
    const { container } = renderGroups({
      activeWorks: [
        work('T-1', 'answer-saved', { answer: { state: 'saved', decision: 'confirm' } }),
        work('T-2', 'answer-saved', {
          answer: {
            state: 'saved',
            decision: 'reject',
            reason: { code: 'COMMIT_BLOCKED', message: 'Git took no commit (index-locked).' },
          },
        }),
        work('T-3', 'awaiting-confirmation', {
          answer: {
            state: 'needs-review',
            decision: 'confirm',
            reason: { code: 'WORKFLOW_CONFIRMATION_CHANGED', message: 'Changed.' },
          },
        }),
      ],
    });
    const rowOf = (taskId: string) =>
      within(screen.getByRole('link', { name: new RegExp(`Task ${taskId}`) }).closest('li')!);
    const groupOf = (name: string) => container.querySelector(`[data-now-group="${name}"]`)!;

    expect(groupOf('in-progress').querySelectorAll('li')).toHaveLength(2);
    expect(groupOf('needs-you').querySelectorAll('li')).toHaveLength(1);
    expect(rowOf('T-1').getByText('Confirmation saved')).toBeTruthy();
    expect(rowOf('T-1').queryAllByRole('button')).toEqual([]);
    expect(rowOf('T-2').getByText('Rejection saved')).toBeTruthy();
    const line = rowOf('T-2').getByText(
      'It will be applied when Git can commit. Check .git/index.lock.',
    );
    // The (i) stands by the line it explains.
    expect(line.contains(rowOf('T-2').getByRole('button', { name: 'Why' }))).toBe(true);
    expect(container.textContent).not.toContain('index-locked');
    expect(rowOf('T-3').getByText('Decide again')).toBeTruthy();
    expect(rowOf('T-3').getByRole('button', { name: 'Review result' })).toBeTruthy();
  });

  it('puts a decision in its group and counts it, with one primary action in the block', () => {
    const decision = (
      id: string,
      at: DecisionInNow['group'],
      carrier: DecisionInNow['carrier'],
    ): DecisionInNow => ({
      key: `decision:${id}`,
      group: at,
      title: `Decision ${id}`,
      carrier,
      text: 'Decided',
      commands: [{ id: 'act', label: `Act ${id}`, onPress: vi.fn(), act: at === 'needs-you' }],
    });
    renderGroups({
      decisions: [
        decision('owner', 'needs-you', { kind: 'owner', reason: 'automation-off' }),
        decision('agent', 'in-progress', {
          kind: 'session',
          state: 'working',
          startedBy: 'automation',
          sessionId: 'session-1',
          provider: 'codex',
          startedAt: new Date().toISOString(),
        }),
        decision('later', 'next', { kind: 'automation' }),
      ],
      next: 'failed',
    });

    expect(within(group('Needs you')!).getByText('Decision owner')).toBeTruthy();
    expect(within(group('In progress')!).getByText('Decision agent')).toBeTruthy();
    // Shown even when the Tasks cannot be read.
    expect(within(group('Next')!).getByText('Decision later')).toBeTruthy();
    expect(filled().map((button) => button.textContent)).toEqual(['Act owner']);
  });

  it('bounds In progress at 4 rows with Show N more, naming the hidden ones that need you', () => {
    renderGroups({
      activeWorks: ['1', '2', '3', '4', '5', '6'].map((id) => work(`T-${id}`, 'working')),
    });
    const inProgress = group('In progress')!;

    expect(within(inProgress).getAllByRole('listitem')).toHaveLength(4);
    fireEvent.click(within(inProgress).getByRole('button', { name: 'Show 2 more' }));
    expect(within(inProgress).getAllByRole('listitem')).toHaveLength(6);
  });

  it("offers each open attempt's commands by its state", () => {
    renderGroups({
      activeWorks: [
        work('T-1', 'waiting-for-owner'),
        work('T-2', 'awaiting-confirmation'),
        work('T-3', 'stopped'),
        work('T-4', 'working'),
        work('T-5', 'stopping'),
        work('T-6', 'owner-working'),
      ],
    });
    const names = (taskId: string) =>
      within(screen.getByRole('link', { name: new RegExp(`Task ${taskId}`) }).closest('li')!)
        .queryAllByRole('button')
        .map((button) => button.textContent || button.getAttribute('aria-label'));

    // Stop agent is the row's ⋯ operation (owner, 2026-12-11).
    expect(names('T-1')).toEqual(['Open session', 'More for Task T-1']);
    expect(names('T-2')).toEqual(['Review result']);
    // A stopped row: SplitButton with Switch agent… and Take over…, and ⋯ with Open session.
    expect(names('T-3')).toEqual([
      'Resume agent',
      'Other ways to run this step',
      'More for Task T-3',
    ]);
    expect(names('T-4')).toEqual(['Open session', 'More for Task T-4']);
    expect(names('T-5')).toEqual(['Open session']);
    expect(names('T-6')).toEqual(['Finish Implement…']);

    fireEvent.pointerDown(
      within(screen.getByRole('link', { name: /Task T-4/ }).closest('li')!).getByRole('button', {
        name: 'More for Task T-4',
      }),
      { button: 0, pointerType: 'mouse' },
    );
    fireEvent.click(screen.getByRole('menuitem', { name: 'Stop agent' }));
    expect(commands.stop).toHaveBeenCalledWith('T-4');
  });

  it('opens Review result directly via onReviewResult instead of opening the Task page', () => {
    const onReviewResult = vi.fn();
    const onOpenTask = vi.fn();
    renderGroups({
      activeWorks: [work('T-2', 'awaiting-confirmation')],
      onOpenTask,
      onReviewResult,
    });

    fireEvent.click(screen.getByRole('button', { name: 'Review result' }));
    expect(onReviewResult).toHaveBeenCalledOnce();
    expect(onOpenTask).not.toHaveBeenCalled();
  });

  it('shows a Task whose agent waits after its Turn ended once, with nothing to stop', () => {
    const waiting = work('T-1', 'waiting-for-owner', { turnEnded: true });
    renderGroups({
      activeWorks: [waiting],
      // The item as the Runtime sends it: `targetId` is the Session.
      attention: [
        entry({
          id: `session-attention.${waiting.sessionId}`,
          kind: 'session',
          title: 'Task T-1 · Implement',
          reason: 'The session waits for your input.',
          targetId: waiting.sessionId!,
          priority: 'high',
          code: 'session-input',
          actor: 'owner',
          action: 'answer-session',
        }),
      ],
    });
    const rows = within(group('Needs you')!).getAllByRole('listitem');

    expect(rows).toHaveLength(1);
    expect(
      within(rows[0]!)
        .getAllByRole('button')
        .map((button) => button.textContent),
    ).toEqual(['Open session']);
  });

  it('fills one command: the first Needs you row, passing on a row without an available one', () => {
    renderGroups({
      attention: [{ ...entry({ id: 'a', code: 'task-broken' }), action: undefined }],
      activeWorks: [work('T-2', 'working')],
      next: { rows: [fresh('T-3')], count: 1 },
    });

    // The Needs you row has no command: In progress's first command is the primary.
    expect(filled().map((button) => button.textContent)).toEqual(['Open session']);
  });

  it('leads with Check outcome and holds every agent start while an outcome is unknown', () => {
    renderGroups({
      // The stopped one stands first, but its agent cannot start before the outcome is known.
      activeWorks: [
        work('T-0', 'stopped'),
        work('T-1', 'outcome-unknown'),
        work('T-2', 'outcome-unknown'),
      ],
      next: { rows: [fresh('T-3')], count: 1 },
    });
    const next = group('Next')!;

    expect(filled()).toEqual([
      within(screen.getByRole('link', { name: /Task T-1/ }).closest('li')!).getByRole('button', {
        name: 'Check outcome',
      }),
    ]);
    expect(disabled(within(next).getByRole('button', { name: 'Run with agent…' }))).toBe(true);
    expect(next.textContent).toContain('Waits until Task T-1’s outcome is known');
  });

  it.each([
    ['the page is stale', {}, undefined, true],
    ['the Session cannot be read', { sessionId: undefined }, undefined, false],
    ['the Session is missing', {}, 'missing', false],
    ['the person may not check it', {}, 'forbidden', false],
  ] as const)('never fills Check outcome when %s', async (_, fields, failed, stale) => {
    const { SessionMissing } = await import('./useTaskRowCommands');
    if (failed) {
      commands.failures.set('T-1', failed === 'missing' ? new SessionMissing() : forbiddenAnswer());
    }

    renderGroups({ activeWorks: [{ ...work('T-1', 'outcome-unknown'), ...fields }] }, stale);

    expect(filled()).toEqual([]);
    expect(disabled(screen.getByRole('button', { name: 'Check outcome' }))).toBe(stale);
  });

  it('keeps a check under way as the one primary, which cannot be pressed again', () => {
    commands.checking.add('T-1');
    renderGroups({ activeWorks: [work('T-1', 'outcome-unknown')] });
    const check = screen.getByRole<HTMLButtonElement>('button', { name: 'Checking…' });

    expect(filled()).toEqual([check]);
    expect(check.disabled).toBe(true);
    expect(check.getAttribute('aria-busy')).toBe('true');
    fireEvent.click(check);
    expect(commands.checkOutcome).not.toHaveBeenCalled();
  });

  it('shows a start in flight as Creating session… with a disabled Starting…', () => {
    commands.starting.add('T-3');
    renderGroups({ next: { rows: [fresh('T-3')], count: 1 } });
    const next = group('Next')!;

    expect(next.textContent).toContain('Creating session…');
    expect(disabled(within(next).getByRole('button', { name: 'Starting…' }))).toBe(true);
  });

  it('opens the agent start of a Next row and offers View all beyond three', () => {
    renderGroups({
      next: { rows: [fresh('T-3'), fresh('T-4'), fresh('T-5')], count: 5 },
    });
    const next = group('Next')!;

    expect(within(next).getByRole('button', { name: /View all/ })).toBeTruthy();
    fireEvent.click(within(next).getAllByRole('button', { name: 'Run with agent…' })[0]!);
    expect(commands.openAgent).toHaveBeenCalledWith('T-3');
    // The first Next row holds the primary when nothing comes before it.
    expect(filled()).toEqual([within(next).getAllByRole('button', { name: 'Run with agent…' })[0]]);
  });

  it('keeps Run with agent visible but disabled while a start is held, with one reason', () => {
    render(
      <LocalizationProvider instance={createSpecFlowI18n('en')}>
        <SpecificationWorkGroups
          specId="spec-1"
          activeWorks={[]}
          attention={[]}
          next={{ rows: [fresh('T-3'), fresh('T-4')], count: 2 }}
          readAt={0}
          fullTaskHref={(taskId) => `/specs/spec-1/tasks/${taskId}`}
          onOpenTask={vi.fn()}
          startHeld
        />
      </LocalizationProvider>,
    );
    const next = group('Next')!;

    const starts = within(next).getAllByRole('button', { name: 'Run with agent…' });
    expect(starts.map(disabled)).toEqual([true, true]);
    expect(
      within(next).getAllByText('Start available after the current execution finishes.'),
    ).toHaveLength(1);
  });

  it('waits for the status of an unknown agent elsewhere, not for the end of an execution', () => {
    renderGroups({
      next: { rows: [fresh('T-3')], count: 1 },
      startHeld: true,
      holdUnknown: true,
    });

    expect(group('Next')!.textContent).toContain(
      'Start available once the agent’s status is known.',
    );
    expect(group('Next')!.textContent).not.toContain('execution finishes');
  });

  it('disables state-changing commands on a stale page, keeps navigation and fills none', () => {
    renderGroups(
      {
        activeWorks: [work('T-4', 'working')],
        next: { rows: [fresh('T-3')], count: 1 },
      },
      true,
    );

    expect(disabled(screen.getByRole('button', { name: 'Run with agent…' }))).toBe(true);
    expect(disabled(screen.getByRole('button', { name: 'Open session' }))).toBe(false);
    expect(filled()).toEqual([]);
  });

  it('leads with the checkout blocker, whose Commit changes… is the primary before In progress', () => {
    git.state = { waits: { runWithAgent: 'uncommitted-files' }, files: [{}, {}], attempts: [] };
    renderGroups({ activeWorks: [work('T-4', 'working')] });

    expect(screen.getByText(/2 uncommitted files/)).toBeTruthy();
    expect(filled().map((button) => button.textContent)).toEqual(['Commit changes…']);

    fireEvent.click(filled()[0]!);
    expect(screen.getByRole('status').textContent).toMatch(/^Sales report: /);
  });

  it('says that the commit of the owner’s own decision failed, and leads with the commit that ends it', () => {
    git.state = {
      waits: { runWithAgent: 'uncommitted-files' },
      files: [{}, {}],
      attempts: [],
      uncommittedDecisions: [
        { step: 'implement', attempt: 1, decision: 'confirm', code: 'COMMIT_BLOCKED' },
      ],
    };
    renderGroups({});

    expect(document.querySelector('[data-now-checkout-blocker]')?.textContent).toMatch(
      /^The commit of your confirmation failed · 2 uncommitted files/,
    );
    expect(screen.queryByText(/Agents wait for a clean checkout/)).toBeNull();
    expect(screen.getByRole('button', { name: 'Why' })).toBeTruthy();
    expect(filled().map((button) => button.textContent)).toEqual(['Commit changes…']);
  });

  // Whoever has the files: the Git state names the reason, and only two of them are the owner's.
  it.each([
    ['an agent works', 'agent-working', false],
    ['it is not known whether an agent still works', 'agent-outcome-unknown', false],
    ['SpecFlow commits the work of an attempt', 'attempt-commit-pending', false],
    ['a suspension waits for a decision', 'held-suspension', false],
    ['the commit of a save failed', 'document-commit-failed', false],
    ['an open attempt left its work', 'attempt-open', false],
    ['another specification commits them', 'other-specification', false],
    ['the commit of an attempt failed', 'attempt-commit-failed', true],
    ['files were changed by hand', 'uncommitted-files', true],
  ])('asks for a commit only where it is the owner’s: %s', (_name, reason, asked) => {
    git.state = { waits: { runWithAgent: reason }, files: [{}, {}], attempts: [] };
    renderGroups({});

    expect(screen.queryByText(/2 uncommitted files/) !== null).toBe(asked);
    expect(screen.queryByRole('button', { name: 'Commit changes…' }) !== null).toBe(asked);
  });

  it('says once that other agents wait for the work of a stopped one, which Resume agent leads out of', () => {
    const waiting = 'Other agents wait until the unfinished work is committed.';
    git.state = { waits: { runWithAgent: 'attempt-open' }, files: [{}, {}], attempts: [] };
    const stopped = [work('T-1', 'stopped')];
    renderGroups({
      activeWorks: stopped,
      next: { rows: [fresh('T-3'), fresh('T-4')], count: 2 },
    });

    expect(within(group('Next')!).getAllByText(waiting)).toHaveLength(1);
    expect(disabled(screen.getAllByRole('button', { name: 'Run with agent…' })[0]!)).toBe(false);
    // The primary and its split half.
    expect(filled().map((button) => button.textContent)).toEqual(['Resume agent', '']);

    cleanup();
    renderGroups({ activeWorks: stopped });
    expect(screen.queryByText(waiting)).toBeNull();
  });

  it('says an unfinished Git operation once above everything it holds, and asks for no commit', () => {
    const held = 'git-operation-in-progress';
    const during = (waits: object) => ({
      waits: { runWithAgent: held, commit: held, close: held, ...waits },
      files: [{}, {}],
      attempts: [],
      operation: { kind: 'rebase', startedBy: 'git' },
    });
    const show = () =>
      renderGroups({
        activeWorks: [work('T-4', 'stopped')],
        next: { rows: [fresh('T-3')], count: 1 },
      });
    git.state = during({});
    show();

    expect(screen.getAllByText('Operation: rebase')).toHaveLength(1);
    expect(screen.queryByRole('button', { name: 'Commit changes…' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Resume agent' })).toBeNull();
    expect(disabled(screen.getByRole('button', { name: 'Run with agent…' }))).toBe(true);
    // Its Session leads, with Take over in the menu beside it.
    expect(filled().map((button) => button.textContent)).toEqual(['Open session', '']);
    cleanup();

    // A working agent ends its own step; nothing of the owner waits.
    renderGroups({ activeWorks: [work('T-4', 'working')] });
    expect(screen.queryByText('Operation: rebase')).toBeNull();
  });

  // T3 review M2: a command that did not happen says why on its row without duplicating the Task link.
  it('says on the row why a command did not happen without duplicating the Task link', async () => {
    const { RowMovedOn } = await import('./useTaskRowCommands');
    commands.failures.set('T-3', new RowMovedOn());
    renderGroups({ next: { rows: [fresh('T-3')], count: 1 } });
    const row = screen.getByRole('link', { name: /Task T-3/ }).closest('li')!;

    expect(within(row).getByRole('alert').textContent).toContain('This task moved on');
    expect(within(row).queryByRole('link', { name: 'Open task' })).toBeNull();
  });

  // Resume continues directly; Take over and Finish still use the Task's NOW.
  it('resumes the stopped attempt directly and opens the Task for Take over… and Finish', () => {
    const onOpenTask = vi.fn();
    renderGroups({
      activeWorks: [work('T-3', 'stopped'), work('T-6', 'owner-working')],
      onOpenTask,
    });
    fireEvent.click(screen.getByRole('button', { name: 'Resume agent' }));
    expect(commands.resume).toHaveBeenCalledWith('T-3');
    expect(onOpenTask).not.toHaveBeenCalled();

    fireEvent.pointerDown(screen.getByRole('button', { name: 'Other ways to run this step' }), {
      button: 0,
      pointerType: 'mouse',
    });
    fireEvent.click(screen.getByRole('menuitem', { name: 'Take over…' }));
    fireEvent.click(screen.getByRole('button', { name: 'Finish Implement…' }));

    expect(onOpenTask.mock.calls).toEqual([
      ['T-3', 'now'],
      ['T-6', 'now'],
    ]);
  });

  // Switch agent… leads and opens its dialog here; Resume agent waits in the ⋯ with the limit,
  // disabled only while the Runtime holds the provider, not by a limit reading of 100% alone.
  it.each([true, false])('leads a stopped row with Switch agent… at a limit, held: %s', (held) => {
    commands.resumeBlocked.set('T-3', { hint: 'Usage limit · 14:20', held });
    try {
      renderGroups({ activeWorks: [work('T-3', 'stopped')] });
      const row = screen.getByRole('link', { name: /Task T-3/ }).closest('li')!;
      expect(
        within(row)
          .getAllByRole('button')
          .map((button) => button.textContent),
      ).toEqual(['Switch agent…', '', '']);
      fireEvent.click(within(row).getByRole('button', { name: 'Switch agent…' }));
      expect(commands.openSwitch).toHaveBeenCalledWith({
        taskId: 'T-3',
        ...(held ? {} : { whenUnavailable: expect.any(Function) as () => void }),
      });
      fireEvent.pointerDown(
        within(row).getByRole('button', { name: 'Other ways to run this step' }),
        {
          button: 0,
          pointerType: 'mouse',
        },
      );
      const resume = screen.getByRole('menuitem', { name: /Resume agent/ });
      expect(resume.getAttribute('aria-disabled') === 'true').toBe(held);
      expect(resume.textContent).toContain('Usage limit · 14:20');
    } finally {
      commands.resumeBlocked.clear();
    }
  });

  it('leads to the Session of an agent that ended its Turn without a result', () => {
    renderGroups({ activeWorks: [work('T-4', 'stopped', { stop: { cause: 'no-result' } })] });
    const row = screen.getByRole('link', { name: /Task T-4/ }).closest('li')!;

    expect(row.textContent).toContain('Waiting for your answer');
    expect(row.textContent).not.toMatch(/Agent stopped|Ended without a result|asked/u);
    expect(within(row).getByRole('button', { name: 'Answer in the session' })).toBeTruthy();
    expect(within(row).queryByRole('button', { name: 'Resume agent' })).toBeNull();
    fireEvent.keyDown(within(row).getByRole('button', { name: /^More for/ }), { key: 'Enter' });
    expect(screen.getAllByRole('menuitem').map((item) => item.textContent)).toEqual([
      'Resume without an answer',
      'Switch agent…',
      'Take over…',
    ]);
    fireEvent.click(screen.getByRole('menuitem', { name: 'Resume without an answer' }));
    expect(commands.resume).toHaveBeenCalledWith('T-4');
  });

  it('keeps the blocked row while the provider of an agent that ended without a result is held', () => {
    commands.resumeBlocked.set('T-4', { hint: 'Usage limit · 14:20', held: true });
    try {
      renderGroups({ activeWorks: [work('T-4', 'stopped', { stop: { cause: 'no-result' } })] });
      const row = screen.getByRole('link', { name: /Task T-4/ }).closest('li')!;

      expect(row.textContent).toContain('Agent stopped');
      expect(within(row).getByRole('button', { name: 'Switch agent…' })).toBeTruthy();
    } finally {
      commands.resumeBlocked.clear();
    }
  });

  // ADR 0036 (C1 PR 2, owner option a): the provider refused to resume at the last Turn. Switch
  // agent… leads, and Resume
  // agent stays available in the ⋯ with why it is not the lead.
  it('leads a stopped row with Switch agent… after a refused resume', () => {
    const onOpenTask = vi.fn();
    renderGroups({
      activeWorks: [work('T-4', 'stopped', { stop: { cause: 'native-resume-refused' } })],
      onOpenTask,
    });
    const row = screen.getByRole('link', { name: /Task T-4/ }).closest('li')!;
    fireEvent.click(within(row).getByRole('button', { name: 'Switch agent…' }));
    expect(commands.openSwitch).toHaveBeenCalledWith({
      taskId: 'T-4',
      whenUnavailable: expect.any(Function) as () => void,
    });
    // The row cannot know whether the interrupt can run: when it cannot, Switch agent… opens the
    // Task's Now, where Resume agent leads (it still can).
    const [{ whenUnavailable }] = commands.openSwitch.mock.calls[0] as [
      { readonly whenUnavailable: () => void },
    ];
    whenUnavailable();
    expect(onOpenTask).toHaveBeenCalledWith('T-4', 'now');
    fireEvent.pointerDown(
      within(row).getByRole('button', { name: 'Other ways to run this step' }),
      {
        button: 0,
        pointerType: 'mouse',
      },
    );
    const resume = screen.getByRole('menuitem', { name: /Resume agent/ });
    expect(resume.getAttribute('aria-disabled')).not.toBe('true');
    expect(resume.textContent).toContain('Provider refused to resume');
  });

  // T3 review M5: a step only a person may do offers the Task's manual start, never the agent.
  it('offers a human-only Next row the start on its Task, not Run with agent', () => {
    const onOpenTask = vi.fn();
    renderGroups({
      next: { rows: [{ ...fresh('T-3'), humanOnly: true }], count: 1 },
      onOpenTask,
    });
    const next = group('Next')!;

    expect(within(next).queryByRole('button', { name: 'Run with agent…' })).toBeNull();
    fireEvent.click(within(next).getByRole('button', { name: 'Execute manually' }));
    expect(onOpenTask).toHaveBeenCalledWith('T-3', 'now');
  });

  // Owner, 2026-12-25: one line says what to do; what SpecFlow waits for is behind the (i).
  it('says in one line what to do about an unknown status, the rest behind its (i)', async () => {
    renderGroups({ activeWorks: [work('T-1', 'outcome-unknown')] });
    const row = screen.getByRole('link', { name: /Task T-1/ }).closest('li')!;

    expect(row.textContent).toContain('Agent status unknown');
    expect(within(row).getByRole('status').textContent).toBe(
      'Check whether the agent has finished.',
    );
    expect(screen.queryByRole('alert')).toBeNull();
    expect(
      within(row)
        .getAllByRole('button')
        .map((button) => button.textContent || button.getAttribute('aria-label')),
    ).toEqual(['About the agent’s status', 'Check outcome', 'More for Task T-1']);

    const about = within(row).getByRole('button', { name: 'About the agent’s status' });
    expect(about.closest('a')).toBeNull();
    expect(screen.queryByText(/end the agent’s process/)).toBeNull();
    fireEvent.click(about);
    expect(await screen.findByText(/end the agent’s process/)).toBeTruthy();
  });

  it('says only why a check did not happen when it was refused or lost', () => {
    commands.failures.set('T-1', lostAnswer());
    renderGroups({ activeWorks: [work('T-1', 'outcome-unknown')] });

    expect(screen.getByRole('alert').textContent).toContain('The answer was lost');
    expect(screen.queryByText('Check whether the agent has finished.')).toBeNull();
  });

  it('says that a check proved nothing, only while the outcome is unknown', () => {
    commands.failures.set('T-1', new OutcomeStillUnknown(undefined));
    renderGroups({ activeWorks: [work('T-1', 'outcome-unknown')] });
    // In place of the line before, in the same live region: no second message.
    expect(screen.getByRole('status').textContent).toBe(
      'The agent may still be working. Check again in a moment.',
    );
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.queryByText('Check whether the agent has finished.')).toBeNull();

    cleanup();
    renderGroups({ activeWorks: [work('T-1', 'stopped')] });
    expect(screen.queryByText(/may still be working/)).toBeNull();
  });

  // Without a record of the attempt there is no Turn to check, and nothing says that it holds the checkout.
  it('leads to the Task of an attempt without a record, and promises no check', () => {
    const onOpenTask = vi.fn();
    renderGroups({
      activeWorks: [work('T-1', 'outcome-unknown', { unrecorded: true })],
      onOpenTask,
    });
    const row = screen.getByRole('link', { name: /Task T-1/ }).closest('li')!;

    expect(row.textContent).toContain(
      'Take the step over if no agent works on it in another clone.',
    );
    expect(row.textContent).not.toContain('Check whether');
    expect(within(row).queryByRole('button', { name: 'Check outcome' })).toBeNull();
    fireEvent.click(within(row).getByRole('button', { name: 'Open task' }));
    expect(onOpenTask).toHaveBeenCalledWith('T-1', 'now');
  });

  it('says that Next could not be read instead of showing none', () => {
    renderGroups({ next: 'failed' });

    expect(screen.getByText('The ready tasks could not be read.')).toBeTruthy();
  });

  it('uses nextExecution on Next rows to show step title, target Session, and Continue with agent SplitButton', () => {
    const row = fresh('T-7');
    renderGroups({
      next: {
        rows: [
          {
            ...row,
            stepTitle: 'Implementation',
            nextExecution: {
              step: { id: 'implement', title: 'Implementation', kind: 'work', purpose: '' },
              human: true,
              agent: {
                kind: 'available',
                launch: {
                  archetype: 'implementer',
                  provider: 'claude',
                  model: 'opus-5-5',
                  effort: 'high',
                },
                session: {
                  preferred: { kind: 'reuse', sessionId: 's-impl' },
                  canStartFresh: true,
                  canReuseCurrent: false,
                  reuse: [
                    {
                      sessionId: 's-impl',
                      source: 'earlier',
                      origin: {
                        step: 'implement',
                        stepTitle: 'Implementation',
                        attempt: 1,
                        at: '2026-12-23T10:00:00.000Z',
                      },
                      available: true,
                      launch: {
                        archetype: 'implementer',
                        provider: 'claude',
                        model: 'opus-5-5',
                        effort: 'high',
                      },
                    },
                  ],
                },
              },
            },
          },
        ],
        count: 1,
      },
    });

    const item = screen.getByRole('link', { name: /Task T-7/ }).closest('li')!;
    expect(item.textContent).toContain('Implementation');
    // The start may propose another agent: the row names none.
    expect(item.textContent).not.toContain('Claude');
    expect(within(item).getByRole('button', { name: 'Continue with agent…' })).toBeTruthy();
    expect(within(item).getByRole('button', { name: 'Other ways to run this step' })).toBeTruthy();

    fireEvent.click(within(item).getByRole('button', { name: 'Continue with agent…' }));
    // The default is no choice of the owner: the start judges it again.
    expect(commands.openAgent).toHaveBeenCalledWith({ taskId: 'T-7' });
  });
});

describe('needsYouAttention', () => {
  it('keeps the items that block every way forward and leaves out those another row shows', () => {
    const entries = [
      entry({ id: 'owner', code: 'owner-action' }),
      entry({ id: 'model', code: 'model-missing' }),
      entry({ id: 'context', code: 'context-unresolved', targetId: 'T-9' }),
      entry({ id: 'confirm', code: 'awaiting-confirmation', targetId: 'T-1' }),
      entry({ id: 'session', kind: 'session', code: 'session-input', targetId: 'session-T-2' }),
      entry({ id: 'adhoc', kind: 'session', code: 'session-input', targetId: 'other' }),
      entry({ id: 'wait', kind: 'specification', code: 'wait-ready-to-settle' }),
      entry({ id: 'new', code: 'something-new' }),
    ];

    expect(
      needsYouAttention(entries, [
        work('T-1', 'awaiting-confirmation'),
        work('T-2', 'waiting-for-owner'),
      ]).map(({ item }) => item.id),
    ).toEqual(['context', 'adhoc', 'new']);
  });
});

describe('RowCommands', () => {
  afterEach(cleanup);

  it('keeps SplitButton menu enabled when all alternatives are disabled so hints remain readable', () => {
    render(
      <LocalizationProvider instance={createSpecFlowI18n('en')}>
        <RowCommands
          primary
          stale={false}
          splitAlternatives
          commands={[
            { id: 'switch', label: 'Switch agent…', onPress: vi.fn(), act: true },
            {
              id: 'resume',
              label: 'Resume agent',
              onPress: vi.fn(),
              act: true,
              disabled: true,
              hint: 'Usage limit · 15:20',
              inMenu: true,
            },
          ]}
        />
      </LocalizationProvider>,
    );

    const trigger = screen.getByRole('button', { name: 'Other ways to run this step' });
    expect(trigger.hasAttribute('disabled')).toBe(false);
    fireEvent.pointerDown(trigger, { button: 0, pointerType: 'mouse' });
    const item = screen.getByRole('menuitem', { name: /Resume agent/ });
    expect(item.getAttribute('aria-disabled')).toBe('true');
    expect(item.textContent).toContain('Usage limit · 15:20');
  });

  it('preserves operational inMenu commands in overflow menu when splitAlternatives cannot use SplitButton', () => {
    render(
      <LocalizationProvider instance={createSpecFlowI18n('en')}>
        <RowCommands
          primary
          stale={false}
          splitAlternatives
          commands={[
            { id: 'one', label: 'Action one', onPress: vi.fn(), act: true },
            { id: 'two', label: 'Action two', onPress: vi.fn(), act: true },
            { id: 'alt', label: 'Take over…', onPress: vi.fn(), act: true, inMenu: true },
          ]}
        />
      </LocalizationProvider>,
    );

    expect(screen.queryByRole('button', { name: 'Other ways to run this step' })).toBeNull();
    fireEvent.pointerDown(screen.getByRole('button', { name: 'Workflow operations' }), {
      button: 0,
      pointerType: 'mouse',
    });
    expect(screen.getByRole('menuitem', { name: 'Take over…' })).toBeTruthy();
  });
});

describe('automation in the groups', () => {
  const row = (look: AutomationInNow['view']['look'], leads: boolean): AutomationInNow => ({
    view: { look, title: 'Automation', facts: ['2 of 6 chosen tasks done'] },
    commands: {
      leads,
      commands: [{ id: 'go', label: 'Continue automation', onPress: vi.fn(), act: true }],
    },
  });
  const next: NextWork = { rows: [fresh('a'), fresh('b')], count: 2 };

  it('offers no start for a queued Task, nor why starts wait when every row is queued', () => {
    renderGroups({
      next,
      queued: new Set(['a', 'b']),
      automation: row('on', false),
      startHeld: true,
    });

    expect(within(group('Next')!).queryAllByRole('button')).toEqual([]);
    expect(within(group('Next')!).getAllByText('Queued for automation')).toHaveLength(2);
    expect(document.querySelector('[data-now-next-held]')).toBeNull();
    expect(filled()).toEqual([]);
  });

  it('takes the primary before Next when the owner continues it', () => {
    renderGroups({ next, automation: row('paused', true) });

    expect(filled().map((button) => button.textContent)).toEqual(['Continue automation']);
  });

  it('holds the starts while a start of automation is under way, and lets none lead', () => {
    // It may be the start of the Task in Next. The recommended start does not turn into a manual one.
    const recommended: NextWork['rows'][number] = {
      ...fresh('b'),
      nextExecution: {
        step: { id: 'implement', title: 'Implementation', kind: 'work', purpose: '' },
        human: true,
        agent: {
          kind: 'available',
          launch: { archetype: 'implementer', provider: 'claude', model: 'opus-5-5' },
        },
      },
    };
    renderGroups({
      next: { rows: [fresh('a'), recommended], count: 2 },
      automation: row('pausing', false),
      automationStarting: true,
    });
    const groupNext = within(group('Next')!);

    expect(filled()).toEqual([]);
    expect(groupNext.getAllByRole('button', { name: 'Run with agent…' }).map(disabled)).toEqual([
      true,
      true,
    ]);
    expect(
      groupNext.getAllByText('Start available after the current execution finishes.'),
    ).toHaveLength(1);
  });

  it('says that a start is left to the owner only where automation left it', () => {
    const started = (taskId: string) => ({
      ...fresh(taskId),
      label: { kind: 'next-step' as const },
    });
    renderGroups({
      next: { rows: [started('b')], count: 1, needsOwner: [started('a')] },
      ownStarts: new Set(['a']),
    });

    expect(group('Needs you')!.textContent).toContain('Automation leaves this start to you');
    expect(group('Needs you')!.textContent).not.toContain('Ready to continue');
    expect(group('Next')!.textContent).toContain('Ready to continue');
  });

  it('stands outside Needs you once it finished, and is not counted there', () => {
    renderGroups({ next, automation: row('finished', false) });
    expect(group('Needs you')).toBeNull();
    cleanup();

    renderGroups({
      attention: ['T-1', 'T-2'].map((targetId) =>
        entry({ id: targetId, code: 'task-broken', targetId }),
      ),
      automation: row('finished', false),
    });
    expect(within(group('Needs you')!).getByText('2')).not.toBeNull();
    const finished = document.querySelector('[data-now-row="automation:finished"]')!;
    expect(finished.closest('[data-now-group]')).toBeNull();
    expect(filled().map((button) => button.textContent)).toEqual(['Act']);
  });

  it('stands last in Needs you once the owner is next', () => {
    renderGroups({
      attention: [entry({ id: 'x', code: 'task-broken', targetId: 'T-1' })],
      automation: row('cannot-go-on', true),
    });
    const rows = within(group('Needs you')!).getAllByRole('listitem');

    expect(rows.map((item) => item.dataset.nowRow)).toEqual([
      'attention:task-broken',
      'automation:cannot-go-on',
    ]);
    expect(filled().map((button) => button.textContent)).toEqual(['Act']);
  });
});
