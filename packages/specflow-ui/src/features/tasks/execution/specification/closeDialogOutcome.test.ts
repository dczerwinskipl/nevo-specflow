import { describe, expect, it } from 'vitest';
import type { CloseMerge, CloseResult, RepositoryBlocker } from '@nevo/specflow-contracts/specs';
import { closings } from '../../../git/next-action/closing.stories-support';
import type { WorkflowRefusal } from '../refusal';
import { askingWorktree } from './close/close.stories-support';
import {
  closeDialogOutcome,
  followed,
  readsPendingClose,
  withRecorded,
  type CloseDialogFacts,
} from './closeDialogOutcome';

const refusal = (code: string, extra: Partial<WorkflowRefusal> = {}): WorkflowRefusal => ({
  code,
  gates: [],
  blockers: [],
  repository: [],
  draftConflicts: [],
  openTasks: [],
  undecidedTasks: [],
  outcomeUnknown: false,
  ...extra,
});

const untracked: RepositoryBlocker = {
  kind: 'uncommitted-changes',
  checkout: 'specification',
  workspaceId: '7b1e2c3d-4f5a-4b6c-8d7e-9f0a1b2c3d4e',
  paths: [{ path: 'specs/active/sso/overview.md', scope: 'specification' }],
  count: 1,
  specificationCount: 1,
};
const missingTarget: RepositoryBlocker = {
  kind: 'integration-target-missing',
  sourceCheckout: 'linked',
  candidates: [],
  otherBranches: [],
  otherBranchCount: 0,
};
const idle: CloseDialogFacts['close'] = { status: 'idle' };
const merge: CloseMerge = {
  status: 'integrates',
  sourceBranch: 'nevo-1/sso',
  targetBranch: 'release/2026.11',
  commitsAhead: 3,
};
const planned: CloseDialogFacts['preview'] = { status: 'success', merge };
const outcome = closeDialogOutcome;

describe('closeDialogOutcome', () => {
  it('is checking, never ready, while the preview runs the repository checks', () => {
    expect(closeDialogOutcome({ preview: { status: 'pending' }, close: idle })).toEqual({
      kind: 'checking',
    });
  });

  it('is ready only once the preview planned the Close, with what it merges', () => {
    expect(closeDialogOutcome({ preview: planned, close: idle })).toEqual({
      kind: 'ready',
      merge,
      filesChanged: false,
    });
  });

  it('is checking again, never ready nor the old answer, while Check again reads the preview', () => {
    // "Check again" after a refused Close: the dialog resets the Close and re-reads the preview.
    expect(closeDialogOutcome({ preview: { status: 'pending' }, close: idle })).toEqual({
      kind: 'checking',
    });
  });

  it('never shows ready for a planned Close while a refusal or a failed check stands', () => {
    const outcomes = [
      closeDialogOutcome({
        preview: planned,
        close: { status: 'error', refusal: refusal('CLOSE_CONFLICT') },
      }),
      closeDialogOutcome({
        preview: { status: 'error', refusal: refusal('GIT_UNAVAILABLE') },
        close: idle,
      }),
      closeDialogOutcome({
        workflowBlockers: [{ kind: 'specification-run', subjectIds: ['spec'], message: '' }],
        preview: planned,
        close: idle,
      }),
    ];

    expect(outcomes.map((outcome) => outcome.kind)).toEqual([
      'not-closed',
      'cannot-start',
      'blocked',
    ]);
  });

  it('lists the repository preconditions a preview refused with as blockers', () => {
    expect(
      closeDialogOutcome({
        preview: {
          status: 'error',
          refusal: refusal('CLOSE_PREFLIGHT', {
            repository: [untracked, missingTarget],
          }),
        },
        close: idle,
      }),
    ).toEqual({
      kind: 'blocked',
      blockers: [],
      repository: [untracked, missingTarget],
    });
  });

  it('names a refused preview by its code, never as an unchanged workflow', () => {
    const cannotStart = (code: string) =>
      closeDialogOutcome({ preview: { status: 'error', refusal: refusal(code) }, close: idle });

    expect(cannotStart('CLOSE_PREFLIGHT')).toEqual({
      kind: 'cannot-start',
      reasonKey: 'workflowExecution.close.refusal.preflight',
    });
    expect(cannotStart('CLOSE_SHARED_WORKTREE')).toEqual({
      kind: 'cannot-start',
      reasonKey: 'workflowExecution.close.refusal.sharedWorktree',
    });
    expect(cannotStart('SOMETHING_NEW')).toEqual({
      kind: 'cannot-start',
      reasonKey: 'workflowExecution.close.refusal.unknown',
    });
    expect(cannotStart('CONTROL_LOCK_BUSY')).toEqual({
      kind: 'cannot-start',
      reasonKey: 'workflowExecution.refusal.busy',
    });
  });

  it('lets a Close refused with repository preconditions replace the ready state', () => {
    expect(
      closeDialogOutcome({
        preview: planned,
        close: {
          status: 'error',
          refusal: refusal('CLOSE_PREFLIGHT', { repository: [untracked] }),
        },
      }),
    ).toEqual({ kind: 'blocked', blockers: [], repository: [untracked] });
  });

  it('shows a refused Close as not closed, without the ready state', () => {
    expect(
      closeDialogOutcome({
        preview: planned,
        close: { status: 'error', refusal: refusal('DOCUMENT_COMMITS_PENDING') },
      }),
    ).toEqual({
      kind: 'not-closed',
      reasonKey: 'workflowExecution.close.refusal.documentsPending',
    });
  });

  it('shows the running Close instead of the ready state', () => {
    expect(closeDialogOutcome({ preview: planned, close: { status: 'pending' } })).toEqual({
      kind: 'closing',
      merge,
    });
  });

  it('says how document commits hold the Close, by their cause', () => {
    const held = (documentCause: string) =>
      closeDialogOutcome({
        preview: {
          status: 'error',
          refusal: refusal('DOCUMENT_COMMITS_PENDING', { documentCause }),
        },
        close: idle,
      });

    // Queued for the automatic commit: it settles by itself, so the dialog keeps checking.
    expect(held('commit-pending')).toEqual({ kind: 'checking', waitingFor: 'documents' });
    // A commit that never settles: after the bounded rechecks it is a refusal, not an endless wait.
    expect(
      closeDialogOutcome({
        preview: {
          status: 'error',
          refusal: refusal('DOCUMENT_COMMITS_PENDING', { documentCause: 'commit-pending' }),
          documentRechecksExhausted: true,
        },
        close: idle,
      }),
    ).toEqual({
      kind: 'cannot-start',
      reasonKey: 'workflowExecution.close.refusal.documentsPending',
    });
    // Without the ledger facts nothing tells that Documents can commit them: Git. Still a hold
    // the person resolves, never a failed check.
    expect(held('commit-uncommitted')).toEqual({
      kind: 'held',
      reasonKey: 'workflowExecution.close.refusal.uncommittedGit',
    });
    expect(held('commit-failed')).toEqual({
      kind: 'cannot-start',
      reasonKey: 'workflowExecution.close.refusal.documentsFailed',
    });
    // The operations that hold the checkout go with it, so each is led to where it is resolved.
    const operations = [{ operationId: 'op-1', kind: 'manual-commit' as const }];
    expect(
      closeDialogOutcome({
        preview: planned,
        close: {
          status: 'error',
          refusal: refusal('DOCUMENT_COMMITS_PENDING', {
            documentCause: 'commit-failed',
            holdOperations: operations,
          }),
        },
      }),
    ).toEqual({
      kind: 'not-closed',
      reasonKey: 'workflowExecution.close.refusal.documentsFailed',
      operations,
    });

    // The ledger facts name the real cause: another specification's Task and step changes, or an
    // abandoned commit, are not "saved documents".
    const ledger = (uncommittedHold: WorkflowRefusal['uncommittedHold']) =>
      closeDialogOutcome({
        preview: {
          status: 'error',
          refusal: refusal('DOCUMENT_COMMITS_PENDING', {
            documentCause: 'commit-uncommitted',
            ...(uncommittedHold ? { uncommittedHold } : {}),
          }),
        },
        close: idle,
      });
    const other = {
      kind: 'specification' as const,
      specId: '1c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f',
      title: 'SSO sign-in',
      workflowState: 3,
      documents: 0,
      count: 3,
      paths: [
        'specs/active/sso-sign-in/.execution/specification.yaml',
        'specs/active/sso-sign-in/tasks/index.yaml',
        'specs/active/sso-sign-in/tasks/build/task.yaml',
      ],
    };
    const facts = {
      reasons: ['auto-commit-off' as const],
      policy: { documents: 'manual' as const, source: 'default' as const },
      owners: [other],
      unreadable: 0,
    };
    // The files go with the reason, for the dialog to list per owner.
    expect(ledger(facts)).toEqual({
      kind: 'held',
      reasonKey: 'workflowExecution.close.refusal.workflowStateUncommitted',
      uncommitted: facts,
    });
    // The Close itself refused for the same hold: held too, not "not closed".
    expect(
      closeDialogOutcome({
        preview: planned,
        close: {
          status: 'error',
          refusal: refusal('DOCUMENT_COMMITS_PENDING', {
            documentCause: 'commit-uncommitted',
            uncommittedHold: facts,
          }),
        },
      }),
    ).toEqual({
      kind: 'held',
      reasonKey: 'workflowExecution.close.refusal.workflowStateUncommitted',
      uncommitted: facts,
    });
    // The step finish is named only when a step is in progress there.
    expect(ledger({ ...facts, owners: [{ ...other, stepInProgress: true }] })).toMatchObject({
      reasonKey: 'workflowExecution.close.refusal.workflowStateUncommittedStep',
    });
    expect(ledger({ ...facts, owners: [{ ...other, stepInProgress: false }] })).toMatchObject({
      reasonKey: 'workflowExecution.close.refusal.workflowStateUncommitted',
    });
    expect(ledger({ ...facts, owners: [{ ...other, documents: 1, count: 4 }] })).toMatchObject({
      reasonKey: 'workflowExecution.close.refusal.documentsUncommitted',
    });
    expect(
      ledger({ ...facts, reasons: ['abandoned'], owners: [{ ...other, documents: 1, count: 4 }] }),
    ).toMatchObject({ reasonKey: 'workflowExecution.close.refusal.uncommittedAbandoned' });
    // What Documents cannot commit is committed with Git: definitions, mixed causes, unreadable.
    const git = { reasonKey: 'workflowExecution.close.refusal.uncommittedGit' };
    expect(
      ledger({
        ...facts,
        owners: [other, { kind: 'definitions', count: 1, paths: ['.nevo/definitions/a.yaml'] }],
      }),
    ).toMatchObject(git);
    expect(ledger({ ...facts, reasons: ['abandoned', 'auto-commit-off'] })).toMatchObject(git);
    expect(ledger({ ...facts, unreadable: 1 })).toMatchObject(git);
  });

  it('shows a Close refused by documents still being committed as not closed', () => {
    expect(
      closeDialogOutcome({
        preview: planned,
        close: {
          status: 'error',
          refusal: refusal('DOCUMENT_COMMITS_PENDING', { documentCause: 'commit-pending' }),
        },
      }),
    ).toEqual({
      kind: 'not-closed',
      reasonKey: 'workflowExecution.close.refusal.documentsPending',
    });
  });

  describe('after the Close', () => {
    const operation = (extra: Partial<CloseResult>): CloseResult => ({
      operationId: 'op-1',
      specId: 'spec',
      kind: 'specification-close',
      status: 'completed',
      ...extra,
    });
    const cleanup = { reason: 'files-in-use' as const, worktree: 'nevo-1' };
    const notMerged = (extra: Partial<CloseResult>) =>
      operation({ status: 'requires-resolution', reason: 'archived-not-merged', ...extra });
    const left = operation({ status: 'cleanup-pending', cleanup });
    const lost: CloseDialogFacts['close'] = {
      status: 'error',
      refusal: refusal('', { outcomeUnknown: true }),
    };
    const waiting: CloseDialogFacts['close'] = {
      status: 'error',
      refusal: refusal('CLOSE_OPERATION_PENDING', { closeReason: 'operation-pending' }),
    };
    const refused = (extra: Partial<WorkflowRefusal>): CloseDialogFacts['preview'] => ({
      status: 'error',
      refusal: refusal('CLOSE_CONFLICT', extra),
    });
    const answered = (result: CloseResult): CloseDialogFacts => ({
      preview: planned,
      close: { status: 'success', result },
    });
    const table: readonly [string, CloseDialogFacts, Partial<ReturnType<typeof outcome>>][] = [
      ['completed', answered(operation({})), { kind: 'closed' }],
      [
        'its worktree still on disk is closed too',
        answered(left),
        { kind: 'cleanup-pending', cleanup },
      ],
      [
        'closed wins over what the archived workflow answers now',
        {
          ...answered(left),
          workflowBlockers: [{ kind: 'specification-run', subjectIds: ['spec'], message: '' }],
        },
        { kind: 'cleanup-pending' },
      ],
      [
        'the last answer replaces the first one',
        { ...answered(left), continued: operation({}) },
        { kind: 'closed' },
      ],
      [
        'archived and not merged, with what refused the merge',
        answered(
          notMerged({
            refusal: {
              code: 'CLOSE_PREFLIGHT',
              reason: 'repository',
              message: '',
              repository: [untracked],
            },
          }),
        ),
        { kind: 'not-merged', repository: [untracked] },
      ],
      [
        'archived and not merged, by the reason when there is no list',
        answered(
          notMerged({
            refusal: { code: 'CLOSE_CONFLICT', reason: 'changed-meanwhile', message: '' },
          }),
        ),
        {
          kind: 'not-merged',
          repository: [],
          reasonKey: 'workflowExecution.close.refusal.conflict',
        },
      ],
      [
        'archived, and the target has the branch all the same',
        answered(notMerged({ mergeState: 'done' })),
        { kind: 'not-merged', merged: true },
      ],
      [
        'archived, and an agent works in a checkout the merge needs',
        answered(
          notMerged({ refusal: { code: 'CLOSE_CONFLICT', reason: 'agent-working', message: '' } }),
        ),
        { kind: 'agent-working', archived: true },
      ],
      [
        'archived and not merged, with the files that conflict',
        answered(notMerged({ conflictPaths: ['src/a.ts'] })),
        {
          kind: 'not-merged',
          repository: [{ kind: 'merge-conflict', paths: ['src/a.ts'], count: 1 }],
        },
      ],
      [
        'stopped on its way',
        answered(operation({ status: 'recovery-required' })),
        { kind: 'unfinished' },
      ],
      ['a lost answer is looked up first', { preview: planned, close: lost }, { kind: 'checking' }],
      [
        'a lost answer of a Close that was done',
        { preview: planned, close: lost, recorded: { status: 'success', operation: left } },
        { kind: 'cleanup-pending' },
      ],
      [
        'a lost answer of a Close that changed nothing',
        { preview: planned, close: lost, recorded: { status: 'success' } },
        { kind: 'not-closed', reasonKey: 'workflowExecution.close.refusal.nothingClosed' },
      ],
      [
        'only a failed look-up leaves the outcome unknown',
        { preview: planned, close: lost, recorded: { status: 'error' } },
        { kind: 'not-closed', reasonKey: 'workflowExecution.refusal.outcomeUnknown' },
      ],
      [
        'an earlier Close to finish',
        {
          preview: planned,
          close: waiting,
          recorded: { status: 'success', operation: operation({ status: 'in-progress' }) },
        },
        { kind: 'unfinished' },
      ],
      [
        'an earlier Close nobody may read',
        { preview: planned, close: waiting, recorded: { status: 'error' } },
        { kind: 'not-closed', reasonKey: 'workflowExecution.close.refusal.operationPending' },
      ],
      [
        'files that changed since they were shown keep the plan',
        {
          preview: planned,
          close: {
            status: 'error',
            refusal: refusal('CLOSE_FILES_NEED_DECISION', {
              closeReason: 'files-need-decision',
              worktree: askingWorktree,
            }),
          },
        },
        { kind: 'ready', filesChanged: true },
      ],
      [
        'an agent in the checkout, by the reason of the refusal',
        {
          preview: planned,
          close: {
            status: 'error',
            refusal: refusal('CLOSE_CONFLICT', { closeReason: 'agent-working' }),
          },
        },
        { kind: 'agent-working', sessionIds: [], onlyWorktree: false },
      ],
      [
        'an agent in the worktree the Close removes',
        {
          preview: refused({
            blockers: [{ kind: 'session-turn-running', subjectIds: ['s-1'], message: '' }],
          }),
          close: idle,
        },
        { kind: 'agent-working', sessionIds: ['s-1'] },
      ],
      [
        'the Close of another Specification in the way',
        { preview: refused({ closeReason: 'held-by-operation', heldBy: 'close' }), close: idle },
        { kind: 'cannot-start', reasonKey: 'workflowExecution.close.refusal.otherClosePending' },
      ],
      [
        'an update of the branch that is not finished',
        {
          preview: refused({ closeReason: 'held-by-operation', heldBy: 'branch-update' }),
          close: idle,
        },
        { kind: 'blocked', branchUpdate: true },
      ],
      [
        'a person who may not close',
        { preview: refused({ forbidden: true }), close: idle },
        { kind: 'cannot-start', reasonKey: 'workflowExecution.close.refusal.forbidden' },
      ],
    ];

    it.each(table)('%s', (_name, facts, expected) => {
      expect(outcome(facts)).toMatchObject(expected);
    });
  });

  it('lists the workflow blockers with the running Sessions before any preview', () => {
    const workflow = { kind: 'specification-run' as const, subjectIds: ['spec'], message: '' };
    const sessions = { kind: 'session-turn-running' as const, subjectIds: ['s-1'], message: '' };

    expect(
      closeDialogOutcome({
        workflowBlockers: [workflow],
        occupancyBlockers: [sessions],
        preview: { status: 'pending' },
        close: idle,
      }),
    ).toEqual({ kind: 'blocked', blockers: [workflow, sessions], repository: [] });
  });
});

describe('a Close through a pull request', () => {
  const closing = closings['ci-running']();
  const answered = (status: CloseResult['status']) =>
    closeDialogOutcome({
      preview: planned,
      close: {
        status: 'success',
        result: {
          operationId: closing.operationId,
          specId: 'sso',
          kind: 'specification-close',
          status,
          closing,
        },
      },
    });

  it.each(['in-progress', 'main-pending'] as const)('goes on by itself: %s', (status) => {
    expect(answered(status)).toEqual({ kind: 'going-on', closing });
  });

  it('closed nothing when it was cancelled', () => {
    expect(answered('cancelled')).toEqual({
      kind: 'not-closed',
      reasonKey: 'workflowExecution.close.refusal.nothingClosed',
    });
  });

  it('is refused while the branch is not in the integration branch', () => {
    const notIntegrated = { reason: 'push-first', branch: 'main' } as const;

    expect(
      closeDialogOutcome({
        preview: { status: 'error', refusal: refusal('CLOSE_PREFLIGHT', { notIntegrated }) },
        close: idle,
      }),
    ).toEqual({ kind: 'not-integrated', refusal: notIntegrated });
  });

  it('is followed as the screen reads it, until it is closed or gone', () => {
    const accepted = answered('in-progress');
    const read = { closing: undefined, closedAt: undefined, wasRead: true };
    const stopped = closings['ci-failed']();

    expect(followed(accepted, { ...read, closing: stopped })).toEqual({
      kind: 'going-on',
      closing: stopped,
    });
    // The first read after the answer may be older than it.
    expect(followed(accepted, { ...read, wasRead: false })).toBe(accepted);
    expect(followed(accepted, read)).toMatchObject({ kind: 'not-closed' });

    const closed = followed(accepted, { ...read, closedAt: '2026-12-30T21:14:00.000Z' });
    expect(closed).toMatchObject({ closing: { closedAt: '2026-12-30T21:14:00.000Z' } });
    expect(closed).not.toHaveProperty('closing.standing');
    expect(closed).toHaveProperty('isOver', true);

    // Closed, and SpecFlow still removes the worktree.
    const removing = followed(accepted, { ...read, closing: closings.worktree() });
    expect(removing).not.toHaveProperty('isOver');
  });

  describe('at the worktree', () => {
    const inUse = closings['worktree-in-use']();
    const { cleanup: _cleanup, ...removing } = inUse;
    const operation = (now: typeof closing): CloseResult => ({
      operationId: now.operationId,
      specId: 'sso',
      kind: 'specification-close',
      status: 'cleanup-pending',
      cleanup: { reason: now.cleanup ?? 'interrupted', worktree: 'one' },
      closing: now,
    });
    const seen = { kind: 'going-on', closing: inUse } as const;
    const alone = { isContinued: false };

    it('says what is recorded once the removal stopped', () => {
      expect(readsPendingClose({ kind: 'going-on', closing: removing })).toBe(false);
      expect(readsPendingClose(seen)).toBe(true);
      const stopped = withRecorded(seen, { operation: operation(inUse) }, alone);
      expect(stopped).toMatchObject({
        kind: 'cleanup-pending',
        cleanup: { reason: 'files-in-use' },
      });
      expect(readsPendingClose(stopped)).toBe(true);

      // The first answer of the Close, from before.
      const before = { ...operation(closing), status: 'in-progress' as const };
      expect(withRecorded(seen, { operation: before }, alone)).toBe(seen);
      expect(withRecorded(seen, undefined, alone)).toBe(seen);
    });

    it('asks nothing while SpecFlow removes it, and shows the request of the person', () => {
      const recorded = { operation: operation(removing) };
      expect(withRecorded(seen, recorded, alone)).toEqual({ kind: 'going-on', closing: removing });
      expect(withRecorded(seen, recorded, { isContinued: true })).toMatchObject({
        kind: 'cleanup-pending',
      });
      expect(
        closeDialogOutcome({ preview: planned, close: idle, continued: recorded.operation }),
      ).toEqual({ kind: 'going-on', closing: removing });
    });

    it('is over when the next attempt of SpecFlow removed it', () => {
      const stopped = withRecorded(seen, { operation: operation(inUse) }, alone);
      for (const outcome of [seen, stopped]) {
        expect(withRecorded(outcome, {}, alone)).toEqual({
          kind: 'going-on',
          closing: removing,
          isOver: true,
        });
      }

      // A Close without a pull request is not followed.
      const { closing: _closing, ...local } = operation(inUse);
      const left = closeDialogOutcome({ preview: planned, close: idle, continued: local });
      expect([readsPendingClose(left), withRecorded(left, {}, alone)]).toEqual([false, left]);
    });
  });
});
