import { afterEach, describe, expect, it, vi } from 'vitest';
import { createSpecificationWorkspaceFixture } from '../../../../../test-support/specs/workspace/fixtures';
import { createFakeWorkspaceRuntime } from '../../../specs/workspace/WorkspaceContext';
import type { AttentionItem } from '../../../specs/read-model';
import {
  subscribeTaskAttention,
  type TaskAttentionRequest,
} from '../../overview/attentionRequests';
import { createSpecFlowI18n } from '../../../../i18n';
import { translateMessage } from '../../../../i18n/message';
import { taskAttentionEntry } from './attentionEntries';
import { takePreparedSessionMessage } from '../../../sessions';

const specId = 'sso';
const data = createSpecificationWorkspaceFixture('working', specId);
const unsubscribe: (() => void)[] = [];
afterEach(() => unsubscribe.splice(0).forEach((stop) => stop()));

function item(fields: Partial<AttentionItem>): AttentionItem {
  return {
    id: 'task-attention.TASK-03',
    kind: 'task',
    title: 'Obsługa odświeżania',
    reason: 'display text',
    actionLabel: '',
    targetId: 'TASK-03',
    ...fields,
  };
}

function entryOf(fields: Partial<AttentionItem>, source: typeof data = data) {
  const actions = createFakeWorkspaceRuntime({
    openTask: vi.fn(),
    openTasks: vi.fn(),
    openFindings: vi.fn(),
    openFeedback: vi.fn(),
    openNotes: vi.fn(),
    noteHref: (noteId: string) => `/specs/${specId}/notes/${noteId}`,
    openNewSession: vi.fn(),
  });
  const requests: TaskAttentionRequest[] = [];
  unsubscribe.push(subscribeTaskAttention(specId, (request) => requests.push(request) > 0));

  return {
    entry: taskAttentionEntry(item(fields), { specId, data: source, actions }),
    actions,
    requests,
  };
}

describe('Requires attention: a workflow item maps its action to the existing flow', () => {
  it('review-tasks opens the Tasks page filtered to the Tasks blocking the Specification', () => {
    const { entry, actions } = entryOf({
      kind: 'specification',
      targetId: undefined,
      code: 'tasks-stuck',
      action: 'review-tasks',
      taskIds: ['T-04', 'T-05'],
    });
    entry.action!.onClick();

    expect(actions.openTasks).toHaveBeenCalledWith({ blocking: 'specification' });
    // The intervention, not the diagnosis (Now carries that).
    expect(entry.title).toEqual({ key: 'taskOverview.attention.stuckTitle', values: { count: 2 } });
    expect(entry.reason).toEqual({ key: 'taskOverview.attention.stuckReason' });
    expect(entry.facts).toEqual([{ key: 'taskOverview.attention.specification' }]);
  });

  it.each([
    ['edit-context', 'context'],
    ['edit-dependencies', 'dependencies'],
  ] as const)('%s opens the Task at its %s section', (action, section) => {
    const { entry, actions } = entryOf({ code: 'context-unresolved', action });
    entry.action!.onClick();

    expect(actions.openTask).toHaveBeenCalledWith('TASK-03', section);
  });

  it.each(['restore-task', 'satisfy-gate'] as const)('%s opens the Task', (action) => {
    const { entry, actions } = entryOf({ code: 'task-broken', action });
    entry.action!.onClick();

    expect(actions.openTask).toHaveBeenCalledWith('TASK-03');
  });

  it('open notes that hold the completion are one entry that opens Notes at its default filter', () => {
    const { entry, actions } = entryOf({
      kind: 'specification',
      targetId: undefined,
      code: 'notes-open',
      action: 'review-notes',
      notes: [
        { noteId: 'n1', title: 'Name the provider' },
        { noteId: 'n2', title: 'Flicker' },
      ],
    });
    entry.action!.onClick();

    const pl = createSpecFlowI18n('pl').t;
    expect(translateMessage(pl, entry.title!)).toBe('2 nierozliczone notatki');
    expect(translateMessage(pl, entry.reason!)).toBe('Blokują zakończenie specyfikacji');
    expect(translateMessage(pl, entry.action!.label)).toBe('Rozpatrz');
    expect(entry.facts).toEqual([]);
    expect(actions.openNotes).toHaveBeenCalledWith();
  });

  it('note files that cannot be read are one entry that counts the notes and opens Notes', () => {
    const file = (noteId: string, name: string) => ({
      noteId,
      path: `specs/sso/.execution/notes/${name}.yaml`,
      reason: 'It is not YAML.',
    });
    const { entry, actions } = entryOf({
      kind: 'specification',
      targetId: undefined,
      code: 'notes-unreadable',
      action: 'review-notes',
      noteFiles: [file('n1', 'n1'), file('n1', 'n1.e1'), file('n2', 'n2')],
    });
    entry.action!.onClick();

    const pl = createSpecFlowI18n('pl').t;
    expect(translateMessage(pl, entry.title!)).toBe('Nie można odczytać 2 notatek');
    expect(translateMessage(pl, entry.reason!)).toBe('Blokują zakończenie specyfikacji');
    expect(entry.facts).toEqual([]);
    expect(actions.openNotes).toHaveBeenCalledWith();
  });

  it('a broken Task reads in the danger tone; others in the attention tone', () => {
    expect(entryOf({ code: 'task-broken', action: 'restore-task' }).entry).toMatchObject({
      tone: 'danger',
      reasonIcon: 'circle-alert',
    });
    expect(entryOf({ code: 'owner-action', action: 'start-step' }).entry).toMatchObject({
      tone: 'attention',
      reasonIcon: 'triangle-alert',
    });
  });

  it('start-step, confirm-definition and cancel-task hand the Task to the Overview flows', () => {
    const start = entryOf({ code: 'owner-action', action: 'start-step' });
    start.entry.action!.onClick();
    const confirm = entryOf({
      code: 'definition-changed',
      action: 'confirm-definition',
      secondaryAction: 'cancel-task',
    });
    confirm.entry.action!.onClick();
    confirm.entry.secondaryAction!.onClick();

    expect([...start.requests, ...confirm.requests]).toEqual(
      expect.arrayContaining([
        { kind: 'start-step', taskId: 'TASK-03' },
        { kind: 'first-start', taskId: 'TASK-03' },
        { kind: 'cancel-task', taskId: 'TASK-03' },
      ]),
    );
  });

  it('a held Task offers Resume (handed to the Overview flow) and Cancel task', () => {
    const held = entryOf({
      code: 'on-hold-blocking',
      action: 'resume-task',
      secondaryAction: 'cancel-task',
    });
    held.entry.action!.onClick();
    held.entry.secondaryAction!.onClick();

    expect(held.entry.action?.label).toEqual({ key: 'taskOverview.attention.action.resume-task' });
    expect(held.requests).toEqual([
      { kind: 'resume-task', taskId: 'TASK-03' },
      { kind: 'cancel-task', taskId: 'TASK-03' },
    ]);
    expect(held.actions.openTask).not.toHaveBeenCalled();
  });

  it("returns the Specification through its own Return dialog, a Task's on the Task page", () => {
    const specification = entryOf({
      kind: 'specification',
      targetId: undefined,
      code: 'tasks-stuck',
      action: 'return-to-step',
    });
    specification.entry.action!.onClick();
    const task = entryOf({ code: 'task-escalated', action: 'return-to-step' });
    task.entry.action!.onClick();

    expect(specification.requests).toContainEqual({ kind: 'return-to-step' });
    expect(task.actions.openTask).toHaveBeenCalledWith('TASK-03');
  });

  it('project settings has no UI yet: no button, its alternative Cancel task is the action', () => {
    const withCancel = entryOf({
      code: 'type-not-allowed',
      action: 'open-project-settings',
      secondaryAction: 'cancel-task',
    });
    withCancel.entry.action!.onClick();

    expect(withCancel.entry.action?.label).toEqual({
      key: 'taskOverview.attention.action.cancel-task',
    });
    expect(withCancel.entry.secondaryAction).toBeUndefined();
    expect(withCancel.requests).toContainEqual({ kind: 'cancel-task', taskId: 'TASK-03' });
    // Archetype configuration alone: the reason says what is needed, without a button.
    expect(
      entryOf({ kind: 'specification', targetId: undefined, action: 'configure-archetype' }).entry
        .action,
    ).toBeUndefined();
  });

  it('names the step it starts, when the item carries it', () => {
    expect(
      entryOf({ code: 'owner-action', action: 'start-step', stepTitle: 'Implementation' }).entry
        .action?.label,
    ).toEqual({ key: 'taskOverview.attention.startNamed', values: { step: 'Implementation' } });
  });

  it('opens the Task when no Overview flow takes the request yet (never a dead click)', () => {
    const actions = createFakeWorkspaceRuntime({ openTask: vi.fn() });
    const entry = taskAttentionEntry(item({ code: 'owner-action', action: 'start-step' }), {
      specId: 'nobody-listens',
      data,
      actions,
    });
    entry.action!.onClick();

    expect(actions.openTask).toHaveBeenCalledWith('TASK-03');
  });

  it('leaves the Task key to the Tasks page and never names a status', () => {
    const { entry } = entryOf({ code: 'owner-action', action: 'start-step' });

    expect(entry.facts).toEqual([]);
  });

  it('words a reason from its facts with the Tasks by title, the key only without one', () => {
    const actions = createFakeWorkspaceRuntime({ openTask: vi.fn(), openTasks: vi.fn() });
    const titled = {
      ...data,
      taskOverview: { rows: [], compact: [], taskTitles: { 'T-12': 'Sign-in button' } },
    };
    const entry = taskAttentionEntry(
      item({
        code: 'dependency-unsatisfiable',
        taskIds: ['T-12', 'T-13'],
        brokenTaskIds: ['T-12', 'T-13'],
      }),
      { specId, data: titled, actions },
    );

    expect(entry.reason).toEqual({
      key: 'taskOverview.attention.reason.dependsOnBroken',
      values: { tasks: ['Sign-in button', 'T-13'] },
    });
  });
});

describe('Requires attention: a decision request (#328 S2)', () => {
  const notes = [
    { noteId: 'n-1', title: 'Keep SAML for legacy tenants?' },
    { noteId: 'n-2', title: 'Drop remember-me?' },
  ];

  it('decision-required opens the first request, and its row opens it too', () => {
    const { entry, actions } = entryOf({
      kind: 'specification',
      targetId: undefined,
      title: notes[0]!.title,
      code: 'decision-required',
      action: 'open-decision',
      secondaryAction: 'return-to-step',
      notes,
    });
    entry.action!.onClick();

    expect(actions.openNotes).toHaveBeenCalledWith('n-1');
    expect(entry.open?.href).toBe('/specs/sso/notes/n-1');
    expect(entry.reason).toEqual({
      key: 'taskOverview.attention.reason.decisionRequiredMore',
      values: { count: 1 },
    });
    expect(entry.facts).toEqual([{ key: 'agentNotes.decision.marker' }]);
  });

  it('decision-unexecuted starts a Specification session with its first message prepared', () => {
    const { entry, actions } = entryOf({
      kind: 'specification',
      targetId: undefined,
      code: 'decision-unexecuted',
      action: 'carry-out-decision',
      notes: [notes[0]!],
    });
    entry.action!.onClick();

    expect(actions.openNewSession).toHaveBeenCalled();
    expect(takePreparedSessionMessage(specId)?.message).toEqual({
      key: 'agentNotes.decision.session.messageRead',
      values: { specId, noteId: 'n-1', title: notes[0]!.title },
    });
    expect(takePreparedSessionMessage(specId)).toBeUndefined();
  });
});

describe('findings that repeat', () => {
  it.each([
    [{ kind: 'still-open-after-fixes', findings: ['F1'], rounds: 2 }, 'findingStillOpen'],
    [{ kind: 'same-place', findings: ['F1', 'F4'], rounds: 3, place: 'a.ts' }, 'findingsSamePlace'],
    [{ kind: 'no-progress', findings: ['F1'], rounds: 1 }, 'findingsNoProgress'],
  ] as const)('name what repeats and open the findings: %o', (signal, key) => {
    const { entry, actions } = entryOf({
      code: 'findings-repeat',
      action: 'review-findings',
      secondaryAction: 'return-to-step',
      findingSignals: [{ ...signal, step: 'review', findings: [...signal.findings] }],
    });

    expect(entry.reason).toMatchObject({
      key: `taskOverview.attention.reason.${key}`,
      values: { count: signal.rounds },
    });
    expect(entry.action?.label).toMatchObject({
      key: 'taskOverview.attention.action.review-findings',
    });
    entry.action!.onClick();
    expect(actions.openFindings).toHaveBeenCalledWith(entry.item.targetId, [signal.findings]);
  });

  it.each([
    [
      { kind: 'still-open-after-fixes', findings: ['F2'], rounds: 2 },
      'F2 is still open after 2 reported fixes',
      'F2 nadal otwarta po 2 zgłoszonych poprawkach',
    ],
    [
      { kind: 'still-open-after-fixes', findings: ['F2'], rounds: 1 },
      'F2 is still open after 1 reported fix',
      'F2 nadal otwarta po 1 zgłoszonej poprawce',
    ],
    [
      { kind: 'same-place', findings: ['F1', 'F4', 'F7'], rounds: 3, place: 'a.ts' },
      'In 3 rounds, a.ts got blocking findings',
      'W 3 rundach zgłoszono do a.ts blokujące uwagi',
    ],
    [
      { kind: 'no-progress', findings: ['F2', 'F5'], rounds: 1 },
      'No progress on F2 and F5 in the last round',
      'Bez postępu w ostatniej rundzie: F2 i F5',
    ],
    [
      { kind: 'no-progress', findings: ['F2'], rounds: 5 },
      'No progress on F2 in the last 5 rounds',
      'Bez postępu w ostatnich 5 rundach: F2',
    ],
  ] as const)('say it in one plain sentence: %o', (signal, en, pl) => {
    const { entry } = entryOf({
      code: 'findings-repeat',
      action: 'review-findings',
      findingSignals: [{ ...signal, step: 'review', findings: [...signal.findings] }],
    });

    const read = (locale: 'en' | 'pl') =>
      translateMessage(createSpecFlowI18n(locale).t, entry.reason!, locale);
    expect(read('en')).toBe(en);
    expect(read('pl')).toBe(pl);
  });

  it('say how many more there are, and open the list at every finding they name', () => {
    const more = { kind: 'same-place' as const, step: 'review', findings: ['F2', 'F6'], rounds: 3 };
    const { entry, actions } = entryOf({
      code: 'findings-repeat',
      action: 'review-findings',
      findingSignals: [
        { kind: 'still-open-after-fixes', step: 'review', findings: ['F2'], rounds: 2 },
        { ...more, place: 'a.ts' },
        { ...more, place: 'b.ts' },
      ],
    });

    const read = (locale: 'en' | 'pl') =>
      translateMessage(createSpecFlowI18n(locale).t, entry.reason!, locale);
    expect(read('en')).toBe(
      'F2 is still open after 2 reported fixes, and 2 more signals in the list',
    );
    expect(read('pl')).toBe(
      'F2 nadal otwarta po 2 zgłoszonych poprawkach (i jeszcze 2 sygnały na liście)',
    );
    entry.action!.onClick();
    expect(actions.openFindings).toHaveBeenCalledWith(entry.item.targetId, [
      ['F2'],
      ['F2', 'F6'],
      ['F2', 'F6'],
    ]);
  });

  it('open the Specification’s own findings without a Task', () => {
    const { entry, actions } = entryOf({
      kind: 'specification',
      targetId: undefined,
      code: 'findings-repeat',
      action: 'review-findings',
    });

    entry.action!.onClick();
    expect(actions.openFindings).toHaveBeenCalledWith(undefined, []);
  });

  it('view-result opens the feedback of the result that sent the work back', () => {
    const result = {
      subject: { kind: 'task', taskId: 'TASK-03' },
      step: { id: 'review', title: 'Review' },
      attempt: 3,
      transition: { id: 'changes', label: 'Changes requested', verdict: 'returns' },
      hasFeedback: true,
    };
    const { entry, actions } = entryOf({ code: 'findings-repeat', action: 'view-result' }, {
      ...data,
      recentResults: { items: [result] },
    } as never);
    entry.action!.onClick();

    expect(actions.openFeedback).toHaveBeenCalledWith({ step: 'review', attempt: 3 }, 'TASK-03');
  });
});
