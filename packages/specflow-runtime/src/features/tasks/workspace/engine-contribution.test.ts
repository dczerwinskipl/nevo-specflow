import {
  ProjectControlLockError,
  WorkflowError,
  type AttentionItem,
  type SpecificationListing,
} from '@nevo/specflow-engine';
import { CurrentSpecWorkflowSchema } from '@nevo/specflow-contracts/specs/overview';
import { WorkspaceAttentionSchema } from '@nevo/specflow-contracts/specs/workspace';
import { Value } from 'typebox/value';
import { describe, expect, it } from 'vitest';

import type { TaskEngine } from '../engine/sources';
import type { ActiveWork, WorkspaceAttention } from '@nevo/specflow-contracts/specs/workspace';
import {
  createEngineRowAttempts,
  createEngineWorkspaceTasks,
  rowAttemptAttentionOf,
  overviewExecutionOf,
  overviewWorkflowOf,
  workspaceAttentionOf,
} from './engine-contribution';

const agent = {
  class: 'agent',
  details: { provider: 'claude', model: 'claude-opus-5-5', sessionId: 'session-a' },
} as const;

describe('workspaceAttentionOf', () => {
  it('passes on what a held Task holds up, as the Engine reports it', () => {
    const item: AttentionItem = {
      subject: { kind: 'task', specId: 'spec', taskId: 'api' },
      step: 'acceptance',
      stepTitle: 'Acceptance',
      reason: 'on-hold-blocking',
      actor: 'owner',
      action: 'resume-task',
      secondaryAction: 'cancel-task',
      blocks: { taskIds: ['screen'], finish: 'acceptance' },
      message:
        'It is on hold and holds up screen and keeps "Acceptance" from finishing: resume it, or cancel it.',
    };

    const record = workspaceAttentionOf(item, new Map([['api', 'API']]));

    expect(record).toMatchObject({
      id: 'task-attention.api',
      kind: 'task',
      title: 'API',
      targetId: 'api',
      code: 'on-hold-blocking',
      action: 'resume-task',
      secondaryAction: 'cancel-task',
      blocks: { taskIds: ['screen'], finish: 'acceptance' },
    });
    expect(Value.Check(WorkspaceAttentionSchema, record)).toBe(true);
  });

  it('gives the Specification’s decision item its own row, titled by its first request (#328 S2)', () => {
    const item: AttentionItem = {
      subject: { kind: 'specification', specId: 'spec' },
      reason: 'decision-required',
      actor: 'owner',
      action: 'open-decision',
      secondaryAction: 'return-to-step',
      notes: [
        { noteId: 'n-1', title: 'Export scope' },
        { noteId: 'n-2', title: 'Retry policy' },
      ],
      message: '2 decision requests wait for you: "Export scope", "Retry policy".',
    };

    const record = workspaceAttentionOf(item, new Map());

    expect(record).toMatchObject({
      id: 'specification-decision',
      kind: 'specification',
      title: 'Export scope',
      code: 'decision-required',
      action: 'open-decision',
      notes: item.notes,
    });
    expect(Value.Check(WorkspaceAttentionSchema, record)).toBe(true);
  });
});

describe('workspaceAttentionOf for note files that do not read back', () => {
  it('is a row of its own with the files and why', () => {
    const noteFiles = [
      { noteId: 'n-1', path: 'docs/specs/one/.execution/notes/n-1.yaml', reason: 'Not YAML.' },
    ];
    const record = workspaceAttentionOf(
      {
        subject: { kind: 'specification', specId: 'spec' },
        reason: 'notes-unreadable',
        actor: 'owner',
        action: 'review-notes',
        noteFiles,
        message: '1 agent note file cannot be read.',
      },
      new Map(),
    );

    expect(record).toMatchObject({
      id: 'specification-note-files',
      kind: 'specification',
      code: 'notes-unreadable',
      action: 'review-notes',
      noteFiles,
    });
    expect(Value.Check(WorkspaceAttentionSchema, record)).toBe(true);
  });
});

describe('workspaceAttentionOf for findings that repeat', () => {
  const item = (subject: AttentionItem['subject']): AttentionItem => ({
    subject,
    step: 'review',
    stepTitle: 'Review',
    reason: 'findings-repeat',
    actor: 'owner',
    action: 'review-findings',
    findingSignals: [
      { kind: 'same-place', step: 'review', findings: ['F1', 'F4'], rounds: 3, place: 'src/a.ts' },
    ],
    message: 'They repeat.',
  });

  it.each([
    [{ kind: 'task', specId: 'spec', taskId: 'api' }, 'task-findings.api'],
    [{ kind: 'specification', specId: 'spec' }, 'specification-findings'],
  ] as const)('gives them a row beside the workflow item', (subject, id) => {
    const record = workspaceAttentionOf(item(subject), new Map());

    expect(record).toMatchObject({
      id,
      code: 'findings-repeat',
      action: 'review-findings',
      findingSignals: item(subject).findingSignals,
    });
    expect(Value.Check(WorkspaceAttentionSchema, record)).toBe(true);
  });
});

describe('overviewWorkflowOf', () => {
  const listing = (standing: SpecificationListing['standing']): SpecificationListing => ({
    standing,
    tasks: { open: 12, total: 12, inProgress: 0, readyToStart: 5 },
    attention: [],
    taskTitles: new Map(),
    progress: { completed: 0, total: 12, cancelled: 0, ended: 0, onHold: 0 },
    preparation: 'prepared',
  });
  const step = { title: 'Waiting for Tasks', position: 6, count: 7 };

  it('carries the Task counts of a wait step only', () => {
    const waiting = overviewWorkflowOf(listing({ kind: 'step', state: 'waiting', step }));
    expect(waiting).toEqual({
      kind: 'step',
      state: 'waiting',
      step,
      tasks: { open: 12, total: 12, inProgress: 0, readyToStart: 5 },
    });
    expect(Value.Check(CurrentSpecWorkflowSchema, waiting)).toBe(true);

    const active = overviewWorkflowOf(
      listing({
        kind: 'step',
        state: 'active',
        step: { ...step, title: 'Breakdown' },
        attempt: { number: 2, startedAt: '2026-11-25T10:00:00.000Z', actor: agent },
      }),
    );
    expect(active).toEqual({
      kind: 'step',
      state: 'active',
      step: { ...step, title: 'Breakdown' },
      attempt: { number: 2, startedAt: '2026-11-25T10:00:00.000Z', actor: agent },
    });
    expect(Value.Check(CurrentSpecWorkflowSchema, active)).toBe(true);
  });

  it('names the hand-off between attempts without its feedback', () => {
    const ready = overviewWorkflowOf(
      listing({
        kind: 'step',
        state: 'ready',
        step,
        handoff: {
          kind: 'transition',
          from: { step: 'review', attempt: 1, title: 'Review the breakdown' },
          transition: 'changes',
          result: 'fail',
          feedback: 'Split the API Task.',
          artifacts: [],
        },
      }),
    );
    expect(ready).toMatchObject({
      handoff: { result: 'fail', from: { title: 'Review the breakdown' } },
    });
    expect(ready).not.toHaveProperty('handoff.feedback');
    expect(Value.Check(CurrentSpecWorkflowSchema, ready)).toBe(true);
  });

  it('passes a run that has not started or has ended on as it is', () => {
    expect(overviewWorkflowOf(listing({ kind: 'not-started' }))).toEqual({ kind: 'not-started' });
    expect(overviewWorkflowOf(listing({ kind: 'ended', outcome: 'completed' }))).toEqual({
      kind: 'ended',
      outcome: 'completed',
    });
    expect(
      overviewWorkflowOf(
        listing({ kind: 'ended', outcome: 'abandoned', abandonedAt: '2026-11-20T09:00:00.000Z' }),
      ),
    ).toEqual({ kind: 'ended', outcome: 'abandoned', abandonedAt: '2026-11-20T09:00:00.000Z' });
  });
});

describe('overviewExecutionOf', () => {
  it('passes the first attention item on as the Overview record, with the Tasks it names', () => {
    const facts = overviewExecutionOf({
      standing: { kind: 'step', state: 'waiting' },
      tasks: { open: 2, total: 2, inProgress: 0, readyToStart: 0 },
      attention: [
        {
          subject: { kind: 'task', specId: 'spec', taskId: 'screen' },
          reason: 'dependency-unsatisfiable',
          actor: 'owner',
          action: 'restore-task',
          message: 'Its dependency api is broken.',
          taskIds: ['api'],
          brokenTaskIds: ['api'],
        },
        {
          subject: { kind: 'specification', specId: 'spec' },
          reason: 'tasks-stuck',
          actor: 'owner',
          action: 'review-tasks',
          message: 'No open Task can progress.',
        },
      ],
      taskTitles: new Map([
        ['api', 'API'],
        ['screen', 'Screen'],
        ['other', 'Other'],
      ]),
      progress: { completed: 0, total: 2, cancelled: 0, ended: 0, onHold: 0 },
      preparation: 'prepared',
    });

    expect(facts.attention).toBe(2);
    expect(facts.firstAttention).toMatchObject({
      first: {
        kind: 'task',
        title: 'Screen',
        code: 'dependency-unsatisfiable',
        action: 'restore-task',
        brokenTaskIds: ['api'],
      },
      taskTitles: { screen: 'Screen', api: 'API' },
    });
    expect(Object.keys(facts.firstAttention?.taskTitles ?? {}).sort()).toEqual(['api', 'screen']);
    expect(Value.Check(WorkspaceAttentionSchema, facts.firstAttention?.first)).toBe(true);
  });
});

describe('overviewExecutionOf: the lead item', () => {
  const listing = (attention: AttentionItem[]): SpecificationListing => ({
    standing: { kind: 'step', state: 'waiting' },
    tasks: { open: 2, total: 2, inProgress: 0, readyToStart: 1 },
    attention,
    taskTitles: new Map([['screen', 'Screen']]),
    progress: { completed: 0, total: 2, cancelled: 0, ended: 0, onHold: 0 },
    preparation: 'prepared',
  });
  const ready: AttentionItem = {
    subject: { kind: 'specification', specId: 'spec' },
    reason: 'owner-action',
    actor: 'owner',
    action: 'start-step',
    message: 'Start Review.',
  };
  const blocked: AttentionItem = {
    subject: { kind: 'task', specId: 'spec', taskId: 'screen' },
    reason: 'context-unresolved',
    actor: 'owner',
    action: 'edit-context',
    message: 'A context path is not found.',
  };

  it('leads with the first item the Overview shows as Needs you; the count stays all', () => {
    const facts = overviewExecutionOf(listing([ready, blocked]));

    expect(facts.attention).toBe(2);
    expect(facts.firstAttention?.first).toMatchObject({ code: 'context-unresolved' });
    expect(facts.firstAttention?.taskTitles).toEqual({ screen: 'Screen' });
  });

  it('never counts or leads with an agent launch setting (the start dialog asks for it)', () => {
    const modelMissing: AttentionItem = {
      subject: { kind: 'task', specId: 'spec', taskId: 'screen' },
      reason: 'model-missing',
      actor: 'owner',
      action: 'start-step',
      message: '"Review" cannot continue on its own.',
    };

    const only = overviewExecutionOf(listing([modelMissing]));
    expect(only.attention).toBe(0);
    expect(only.firstAttention).toBeUndefined();

    const mixed = overviewExecutionOf(listing([modelMissing, ready]));
    expect(mixed.attention).toBe(1);
    expect(mixed.firstAttention?.first).toMatchObject({ code: 'owner-action' });
  });

  it('leads with the first item when none needs a person', () => {
    expect(overviewExecutionOf(listing([ready])).firstAttention?.first).toMatchObject({
      code: 'owner-action',
    });
  });
});

describe('createEngineWorkspaceTasks', () => {
  const engineFailing = (error: Error): TaskEngine => ({
    openWorkflow: () => Promise.reject(error),
    specification: () =>
      Promise.resolve({ projectId: 'project-1', workspaceId: 'workspace-1', title: 'Spec' }),
    mainDocument: () => Promise.resolve({ state: 'available', data: null }),
  });

  it('says busy, with certainty, while another writer holds the control lock', async () => {
    const read = createEngineWorkspaceTasks(
      engineFailing(new ProjectControlLockError('CONTROL_LOCK_BUSY', 'Busy.')),
    );
    expect((await read('spec-1')).section).toEqual({ state: 'unavailable', reason: 'source_busy' });
  });

  it('says only a recovery helps while a process nothing proves stopped holds the lock', async () => {
    const read = createEngineWorkspaceTasks(
      engineFailing(new ProjectControlLockError('CONTROL_LOCK_RECOVERY_REQUIRED', 'Held.')),
    );
    expect((await read('spec-1')).section).toEqual({
      state: 'unavailable',
      reason: 'source_recovery',
    });
  });

  it('says unavailable for any other source failure', async () => {
    const read = createEngineWorkspaceTasks(
      engineFailing(Object.assign(new Error('EACCES'), { code: 'EACCES' })),
    );
    expect((await read('spec-1')).section).toEqual({
      state: 'unavailable',
      reason: 'source_unavailable',
    });
  });
});

describe('rowAttemptAttentionOf: the items a list row adds from the attempt rows (#378)', () => {
  const work = (taskId: string, state: ActiveWork['state']): ActiveWork => ({
    taskId,
    taskTitle: taskId,
    step: { id: 'implement', title: 'Implement' },
    attempt: 1,
    state,
    needsOwner: ['awaiting-confirmation', 'stopped', 'outcome-unknown'].includes(state),
    actor: { provider: 'claude' },
    activityAt: '2026-12-01T10:00:00.000Z',
  });
  const taskItem = (taskId: string, code: string): WorkspaceAttention => ({
    id: `task-attention.${taskId}`,
    kind: 'task',
    title: taskId,
    targetId: taskId,
    reason: code,
    code,
  });
  const held = taskItem('held', 'awaiting-confirmation');
  const result = taskItem('result', 'awaiting-confirmation');
  const stopped = taskItem('stopped', 'attempt-interrupted');
  const own: WorkspaceAttention = {
    id: 'specification-attention.spec.attempt',
    kind: 'specification',
    title: 'Spec',
    reason: 'stopped',
    code: 'attempt-interrupted',
  };

  it("adds a held suspension's item in the Overview's order, never a result the listing has", () => {
    const items = rowAttemptAttentionOf({
      own,
      works: [
        work('result', 'awaiting-confirmation'),
        work('stopped', 'stopped'),
        work('working', 'working'),
        work('held', 'awaiting-confirmation'),
      ],
      positions: new Map([
        ['result', 'awaiting-confirmation'],
        ['stopped', 'active'],
        ['working', 'active'],
        ['held', 'active'],
      ]),
      attention: [result, held, stopped],
    });

    // The held attempt is active (its run is not at awaiting-confirmation): the Specification's
    // listing has no item for it, so the row adds it once. The result's item is the listing's own.
    expect(items).toEqual([own, stopped, held]);
  });

  it('throws when the reading fails (an unreadable attempt journal), so the list logs that row', async () => {
    const engine = (error: Error): TaskEngine => ({
      openWorkflow: () => Promise.reject(error),
      specification: () =>
        Promise.resolve({ projectId: 'project-1', workspaceId: 'workspace-1', title: 'Spec' }),
      mainDocument: () => Promise.resolve({ state: 'available', data: null }),
    });

    await expect(
      createEngineRowAttempts(
        engine(new WorkflowError('WORKFLOW_STATE_CORRUPT', 'An attempt record is unreadable.')),
      )('spec-1'),
    ).rejects.toBeInstanceOf(Error);
    // A busy lock is the row's own read's to say: nothing to log.
    await expect(
      createEngineRowAttempts(engine(new ProjectControlLockError('CONTROL_LOCK_BUSY', 'Busy.')))(
        'spec-1',
      ),
    ).resolves.toBeUndefined();
  });
});
