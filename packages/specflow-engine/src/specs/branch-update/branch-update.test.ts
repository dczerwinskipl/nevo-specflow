import { mkdir, mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import type { SpecFlowEngine } from '../../application';
import { record, runRecord, SPEC } from '../../workflow/state/store-contract.test-support';
import { SharedResourceError } from '../durable/claims';
import { assertBranchUpdateClaimsAvailable, branchUpdateAdmitsTurn } from './claims';
import { parseBranchUpdateJournal } from './codec';
import { decideFromEvidence, type MergeEvidence } from './evidence';
import { nextBranchUpdate, publishReservedBranchUpdate } from './journal-store';
import { recordOf } from './history';
import { hasConflictMarkers, isBinaryContent } from './markers';
import { branchUpdateMessage, parseSpecFlowTrailers } from './message';
import {
  BRANCH_UPDATE_JOURNAL_VERSION,
  BRANCH_UPDATE_RELATIVE_DIR,
  type BranchUpdateJournal,
  type BranchUpdatePlan,
} from './model';
import { runsStoppedBy } from './preview';
import { readBranchUpdateProgress } from './stage';
import { decideStartPoint } from './start-point';
import { runningInProcess } from './steps';

const PROJECT = { project: { projectId: 'project-1' } };
const ID = '3f2b8c1e-5a7d-4e90-8b6a-1c2d3e4f5a6b';
const WORKSPACE = '11111111-1111-4111-8111-111111111111';
const H = 'a'.repeat(40);
const T = 'b'.repeat(40);
const M = 'c'.repeat(40);
const TREE = 'd'.repeat(40);
const OTHER_TREE = 'e'.repeat(40);
const HASH = 'f'.repeat(64);
const NOW = '2026-12-16T10:00:00.000Z';
const LATER = '2026-12-16T10:00:05.000Z';

const plan: BranchUpdatePlan = {
  specId: 'spec-a',
  occupants: ['spec-a'],
  workspaceId: WORKSPACE,
  root: '/work/project',
  primary: false,
  branch: 'spec/a',
  head: H,
  integration: { branch: 'main', source: 'configured', commit: T },
  base: 'git',
  mergeCommit: T,
  configRevision: HASH,
  registryRevision: 3,
};

const conflicts: BranchUpdateJournal = {
  version: BRANCH_UPDATE_JOURNAL_VERSION,
  projectId: 'project-1',
  operationId: ID,
  stage: 'conflicts',
  plan,
  resolvers: [],
  createdAt: NOW,
  updatedAt: NOW,
  conflicts: { sha256: HASH, bytes: 20, count: 1 },
  mergedIndexTree: TREE,
};

const merging: MergeEvidence = {
  head: H,
  branch: 'spec/a',
  mergeHead: T,
  indexLocked: false,
  unmerged: 1,
  clean: false,
  worktreeMatchesIndex: false,
  indexMatches: [],
};
const atHead: MergeEvidence = { ...merging, mergeHead: undefined, unmerged: 0, clean: true };
const concluded = (ours: boolean, tree = TREE): MergeEvidence => ({
  ...atHead,
  head: M,
  headCommit: { parents: [H, T], tree, ours },
});

describe('decideStartPoint', () => {
  const own = { createdCheckout: true } as const;

  it('is available only when the branch still starts from F', () => {
    expect(decideStartPoint({ createdCheckout: true })).toEqual({
      status: 'unavailable',
      reason: 'no-create-commit',
    });
    expect(decideStartPoint({ createdCheckout: true, createIsRoot: true })).toMatchObject({
      reason: 'no-start-commit',
    });
    expect(decideStartPoint({ ...own, startCommit: H, startInIntegration: true })).toEqual({
      status: 'not-applicable',
      reason: 'start-in-integration',
    });
    expect(decideStartPoint({ ...own, startCommit: H })).toMatchObject({ reason: 'no-merge-base' });
    expect(
      decideStartPoint({ ...own, startCommit: H, mergeBaseOfHead: T, mergeBaseOfStart: M }),
    ).toMatchObject({ reason: 'merged-since-start' });
    expect(
      decideStartPoint({ ...own, startCommit: H, mergeBaseOfHead: M, mergeBaseOfStart: M }),
    ).toEqual({ status: 'available', startCommit: H });
  });

  it('is never offered where F is not where this branch started', () => {
    const facts = { startCommit: H, mergeBaseOfHead: M, mergeBaseOfStart: M };
    // A Create into an existing checkout, or a checkout moved to another branch.
    expect(decideStartPoint({ ...facts, createdCheckout: false })).toEqual({
      status: 'unavailable',
      reason: 'not-created-checkout',
    });
    // A worktree created before SpecFlow recorded which Create made it.
    expect(
      decideStartPoint({ ...facts, createdCheckout: false, creationUnrecorded: true }),
    ).toEqual({ status: 'unavailable', reason: 'creation-not-recorded' });
  });
});

describe('decideFromEvidence', () => {
  const at = (stage: BranchUpdateJournal['stage'], extra: Partial<BranchUpdateJournal> = {}) => ({
    ...conflicts,
    stage,
    ...extra,
  });

  it('treats a lock, another operation or a changed branch as ambiguous', () => {
    expect(
      decideFromEvidence(at('merge-initiated'), { ...merging, indexLocked: true }),
    ).toMatchObject({ action: 'recovery-required', reason: 'index-locked' });
    expect(
      decideFromEvidence(at('merge-initiated'), { ...merging, otherOperation: 'rebase' }),
    ).toMatchObject({ action: 'recovery-required', reason: 'other-git-operation' });
    expect(decideFromEvidence(at('conflicts'), { ...merging, branch: 'x' })).toMatchObject({
      action: 'recovery-required',
      reason: 'branch-changed',
      facts: { branch: 'x', unmerged: 1 },
    });
  });

  it('keeps a waiting update where it is while Git holds the index lock', () => {
    const locked = { ...merging, indexLocked: true };
    expect(decideFromEvidence(at('conflicts'), locked)).toEqual({ action: 'stay' });
    expect(decideFromEvidence(at('recovery-required'), locked)).toEqual({ action: 'stay' });
  });

  it('decides a cut after merge-initiated', () => {
    expect(decideFromEvidence(at('merge-initiated'), atHead)).toEqual({
      action: 'aborted',
      outcome: 'not-started',
    });
    expect(decideFromEvidence(at('merge-initiated'), { ...atHead, clean: false })).toMatchObject({
      reason: 'partial-merge',
    });
    expect(decideFromEvidence(at('merge-initiated'), merging)).toEqual({ action: 'conflicts' });
    expect(decideFromEvidence(at('merge-initiated'), { ...merging, unmerged: 0 })).toEqual({
      action: 'merged-clean',
    });
  });

  it('commits a clean merge again only when the index still holds the merged tree', () => {
    const clean = { ...merging, unmerged: 0, worktreeMatchesIndex: true, indexMatches: [TREE] };
    expect(decideFromEvidence(at('merged-clean'), clean)).toEqual({ action: 'commit' });
    expect(decideFromEvidence(at('merged-clean'), { ...clean, indexMatches: [] })).toEqual({
      action: 'conflicts',
    });
  });

  it('decides a cut after commit-initiated from HEAD', () => {
    const journal = at('commit-initiated', { commit: { tree: TREE } });
    expect(decideFromEvidence(journal, concluded(true))).toEqual({
      action: 'completed',
      outcome: 'merged',
      sha: M,
    });
    // Stopped after the branch moved, before the merge ended; only the Engine leaves that state.
    expect(decideFromEvidence(journal, { ...concluded(true), mergeHead: T })).toEqual({
      action: 'completed',
      outcome: 'merged',
      sha: M,
      merging: true,
    });
    expect(decideFromEvidence(journal, { ...concluded(false), mergeHead: T })).toMatchObject({
      action: 'recovery-required',
    });
    expect(decideFromEvidence(journal, concluded(true, OTHER_TREE))).toMatchObject({
      reason: 'unexpected-commit-content',
    });
    expect(decideFromEvidence(journal, { ...merging, unmerged: 0, indexMatches: [TREE] })).toEqual({
      action: 'commit',
    });
    expect(decideFromEvidence(journal, { ...merging, unmerged: 0 })).toEqual({
      action: 'conflicts',
    });
    expect(decideFromEvidence(journal, atHead)).toMatchObject({ action: 'recovery-required' });
  });

  it('hands an interrupted Continue back to the owner', () => {
    const staged = { ...merging, unmerged: 0, indexMatches: [TREE] };
    expect(decideFromEvidence(at('staging'), staged)).toEqual({ action: 'conflicts' });
    expect(decideFromEvidence(at('staging'), atHead)).toEqual({
      action: 'aborted',
      outcome: 'aborted-outside',
    });
    expect(decideFromEvidence(at('staging'), concluded(false))).toMatchObject({
      action: 'completed',
    });
  });

  it('reads plain Git work on a waiting update', () => {
    expect(decideFromEvidence(at('conflicts'), merging)).toEqual({ action: 'stay' });
    expect(decideFromEvidence(at('conflicts'), atHead)).toEqual({
      action: 'aborted',
      outcome: 'aborted-outside',
    });
    expect(decideFromEvidence(at('conflicts'), concluded(false))).toEqual({
      action: 'completed',
      outcome: 'concluded-outside',
      sha: M,
    });
    expect(decideFromEvidence(at('conflicts'), { ...atHead, clean: false })).toMatchObject({
      action: 'recovery-required',
    });
  });

  it('finishes or repeats an abort', () => {
    expect(decideFromEvidence(at('abort-initiated'), { ...atHead, clean: false })).toEqual({
      action: 'aborted',
      outcome: 'aborted',
    });
    expect(decideFromEvidence(at('abort-initiated'), merging)).toEqual({ action: 'abort' });
  });

  it('leaves recovery-required only on clear evidence', () => {
    expect(decideFromEvidence(at('recovery-required'), merging)).toEqual({ action: 'conflicts' });
    expect(decideFromEvidence(at('recovery-required'), { ...atHead, clean: false })).toMatchObject({
      action: 'recovery-required',
    });
  });
});

describe('conflict markers', () => {
  const bytes = (text: string) => Buffer.from(text, 'utf8');

  it('finds the start and end markers and ignores a Markdown underline', () => {
    expect(hasConflictMarkers(bytes('a\n<<<<<<< HEAD\nb\n=======\nc\n>>>>>>> main\n'))).toBe(true);
    expect(hasConflictMarkers(bytes('a\r\n>>>>>>>\r\n'))).toBe(true);
    expect(hasConflictMarkers(bytes('Title\n=======\n\ntext <<<<<<< inline\n'))).toBe(false);
    expect(hasConflictMarkers(bytes('<<<<<<<< eight\n'))).toBe(false);
  });

  it('treats a NUL byte as binary, which has no markers', () => {
    const binary = Buffer.concat([bytes('<<<<<<< HEAD\n'), Buffer.from([0])]);
    expect(isBinaryContent(binary)).toBe(true);
    expect(hasConflictMarkers(binary)).toBe(false);
  });
});

describe('merge commit attribution', () => {
  it('writes every resolver Session with its agents and reads them back', () => {
    const message = branchUpdateMessage({
      plan: { ...plan, occupants: ['spec-a', 'spec-b'] },
      conflicts: 3,
      included: 1,
      resolvers: [
        {
          sessionId: 'session-1',
          recordedAt: NOW,
          agents: [
            { provider: 'claude-code', model: 'opus' },
            { provider: 'codex', model: 'gpt' },
          ],
        },
        // Chosen but never ran a Turn: resolved nothing, so it is not named.
        { sessionId: 'session-idle', recordedAt: NOW, agents: [] },
        { sessionId: 'session-2', recordedAt: LATER, agents: [{ provider: 'claude-code' }] },
      ],
    });

    expect(message.subject).toBe('spec(update): merge main into spec/a');
    expect(message.body).toContain('Conflicts: 3, resolved with agents claude-code · opus');
    expect(message.trailers).toContain('Nevo-Included: 1');
    expect(message.trailers.join('\n')).not.toContain('session-idle');

    const parsed = parseSpecFlowTrailers(message.trailers);
    expect(parsed).toMatchObject({
      action: 'branch-update',
      specIds: ['spec-a', 'spec-b'],
      integration: { branch: 'main', commit: T },
      conflicts: 3,
      resolvers: [
        {
          sessionId: 'session-1',
          agents: [
            { provider: 'claude-code', model: 'opus' },
            { provider: 'codex', model: 'gpt' },
          ],
        },
        { sessionId: 'session-2', agents: [{ provider: 'claude-code' }] },
      ],
    });
    expect(parsed.agent).toBeUndefined();
  });

  it('says the owner resolved conflicts no agent touched', () => {
    const message = branchUpdateMessage({ plan, conflicts: 2, included: 0, resolvers: [] });
    expect(message.body).toContain('Conflicts: 2, resolved by the owner.');
    expect(parseSpecFlowTrailers(message.trailers).resolvers).toEqual([]);
  });

  it('reads the Task, attempt and model of an attempt commit', () => {
    expect(
      parseSpecFlowTrailers([
        'Nevo-Action: attempt-commit',
        'Nevo-Attempt: attempt-1',
        'Nevo-Step: implement#2',
        'Nevo-Model: opus',
        'Nevo-Task: task-7',
      ]),
    ).toEqual({
      action: 'attempt-commit',
      attempt: { attemptId: 'attempt-1', step: 'implement', number: 2 },
      taskId: 'task-7',
      specIds: [],
      agent: { model: 'opus' },
      resolvers: [],
    });
  });
});

describe('the update as a claim source', () => {
  const resolving: BranchUpdateJournal = {
    ...conflicts,
    resolvers: [{ sessionId: 'session-1', recordedAt: NOW, agents: [] }],
  };
  const checkout = [`checkout:${WORKSPACE}`];

  it('admits only a Turn of the current resolver bound to this operation, while in conflicts', () => {
    expect(branchUpdateAdmitsTurn(resolving, { operationId: ID, sessionId: 'session-1' })).toBe(
      true,
    );
    expect(branchUpdateAdmitsTurn(resolving, { operationId: ID, sessionId: 'session-2' })).toBe(
      false,
    );
    expect(
      branchUpdateAdmitsTurn(resolving, { operationId: 'other', sessionId: 'session-1' }),
    ).toBe(false);
    expect(branchUpdateAdmitsTurn(resolving, undefined)).toBe(false);
    // Continue's claim (`staging`) ends the exemption before anything is staged.
    for (const stage of ['staging', 'commit-initiated'] as const) {
      expect(
        branchUpdateAdmitsTurn(
          { ...resolving, stage },
          { operationId: ID, sessionId: 'session-1' },
        ),
      ).toBe(false);
    }
  });

  it('refuses every other claim on the checkout and admits the resolver', () => {
    const refused = (self: Parameters<typeof assertBranchUpdateClaimsAvailable>[2]) => () =>
      assertBranchUpdateClaimsAvailable([resolving], checkout, self);

    expect(refused({ kind: 'external', operationId: 'turn-1' })).toThrow(SharedResourceError);
    expect(
      refused({
        kind: 'external',
        operationId: 'turn-1',
        branchUpdate: { operationId: ID, sessionId: 'session-2' },
      }),
    ).toThrow(/resolver Session/u);
    expect(
      refused({
        kind: 'external',
        operationId: 'turn-1',
        branchUpdate: { operationId: ID, sessionId: 'session-1' },
      }),
    ).not.toThrow();
    expect(refused({ kind: 'branch-update', operationId: ID })).not.toThrow();
    expect(() =>
      assertBranchUpdateClaimsAvailable([resolving], ['spec:spec-a'], undefined),
    ).toThrow(SharedResourceError);
    expect(() =>
      assertBranchUpdateClaimsAvailable(
        [{ ...resolving, stage: 'aborted', outcome: 'aborted', settledAt: LATER }],
        checkout,
        undefined,
      ),
    ).not.toThrow();
  });
});

describe('journal transitions', () => {
  it('drops what the next stage does not keep and parses back', () => {
    expect(() =>
      nextBranchUpdate(conflicts, 'commit-initiated', { commit: { tree: TREE } }, LATER),
    ).toThrow(expect.objectContaining({ code: 'BRANCH_UPDATE_STATE_INVALID' }));
    const staging = nextBranchUpdate(conflicts, 'staging', {}, LATER);
    expect(parseBranchUpdateJournal(PROJECT, staging, ID)).toEqual(staging);
    const committing = nextBranchUpdate(
      staging,
      'commit-initiated',
      { commit: { tree: TREE } },
      LATER,
    );
    expect(parseBranchUpdateJournal(PROJECT, committing, ID)).toEqual(committing);

    const done = nextBranchUpdate(committing, 'completed', { outcome: 'merged', sha: M }, LATER);
    expect(done).toMatchObject({ stage: 'completed', outcome: 'merged', sha: M, settledAt: LATER });
    expect(done.commit).toBeUndefined();
    expect(parseBranchUpdateJournal(PROJECT, done, ID)).toEqual(done);
  });

  it('keeps what the owner accepted when a Continue goes back to the conflicts', () => {
    const kept = { sha256: 'e'.repeat(64), bytes: 40, count: 2 };
    const staging = nextBranchUpdate(conflicts, 'staging', { kept }, LATER);
    const committing = nextBranchUpdate(
      staging,
      'commit-initiated',
      { commit: { tree: TREE } },
      LATER,
    );
    // A refused commit (or an interrupted staging) hands the update back with the acceptance.
    const back = nextBranchUpdate(committing, 'conflicts', { reason: 'commit-refused' }, LATER);
    expect(back.kept).toEqual(kept);
    expect(parseBranchUpdateJournal(PROJECT, back, ID)).toEqual(back);
    // A payload written without it (a new conflict pin) drops it.
    expect(nextBranchUpdate(staging, 'conflicts', { kept: null }, LATER).kept).toBeUndefined();
  });

  it('names each accepted conflict with its kind, never a deletion as a kept version', () => {
    const message = branchUpdateMessage({
      plan,
      conflicts: 2,
      included: 0,
      resolvers: [],
      accepted: [
        { path: 'logo.png', kind: 'binary' },
        { path: 'old.txt', kind: 'delete-modify' },
      ],
    });
    expect(message.body).toContain(
      'Accepted by the owner as resolved: logo.png (binary), old.txt (delete-modify).',
    );
    expect(message.trailers).toContain('Nevo-Accepted-As-Is: 2');
  });

  it('reads a journal with and without the remote the integration tip came from', () => {
    const fromRemote = {
      ...conflicts,
      plan: { ...plan, integration: { ...plan.integration, remote: 'origin' } },
    };
    expect(parseBranchUpdateJournal(PROJECT, conflicts, ID)).toEqual(conflicts);
    expect(parseBranchUpdateJournal(PROJECT, fromRemote, ID)).toEqual(fromRemote);
    expect(branchUpdateMessage({ ...fromRemote, conflicts: 0, included: 0 }).subject).toBe(
      'spec(update): merge origin/main into spec/a',
    );
    expect(() =>
      parseBranchUpdateJournal(
        PROJECT,
        {
          ...conflicts,
          plan: { ...plan, integration: { ...plan.integration, source: 'upstream' } },
        },
        ID,
      ),
    ).toThrow(expect.objectContaining({ code: 'BRANCH_UPDATE_JOURNAL_CORRUPT' }));
  });

  it('reads and names the merged change requests an update took into account', () => {
    const merged = { changes: [{ headCommit: M, mergeCommit: T }], takenBack: 'keep' as const };
    const bridge = { commit: OTHER_TREE, startCommit: M };
    const parse = (change: object) =>
      parseBranchUpdateJournal(PROJECT, { ...conflicts, plan: { ...plan, ...change } }, ID).plan;

    expect(parse({ merged })).toMatchObject({ merged });
    expect(parse({ merged, bridge, mergeCommit: OTHER_TREE })).toMatchObject({ merged, bridge });
    // Where it is only possible that some were merged, the bridge leaves the records out.
    expect(parse({ bridge, mergeCommit: OTHER_TREE })).toMatchObject({ bridge });
    for (const incoherent of [
      { merged, bridge },
      { merged: { ...merged, changes: [] } },
      { merged: { ...merged, takenBack: 'drop' } },
      { merged, bridge, mergeCommit: OTHER_TREE, base: 'start-point' },
    ]) {
      expect(() => parse(incoherent)).toThrow(
        expect.objectContaining({ code: 'BRANCH_UPDATE_JOURNAL_CORRUPT' }),
      );
    }

    const { body, trailers } = branchUpdateMessage({
      plan: { ...plan, merged },
      conflicts: 0,
      included: 0,
      resolvers: [],
    });
    expect(body).toContain('main already has the work of this branch up to cccccccc');
    expect(trailers).toEqual(
      expect.arrayContaining([
        'Nevo-Base: merged',
        `Nevo-Assumes-Integrated: ${M}`,
        'Nevo-Taken-Back: keep',
      ]),
    );
  });

  it('refuses an illegal move and an incoherent record', () => {
    expect(() => nextBranchUpdate(conflicts, 'merge-initiated', {}, LATER)).toThrow(
      expect.objectContaining({ code: 'BRANCH_UPDATE_STATE_INVALID' }),
    );
    expect(() =>
      parseBranchUpdateJournal(PROJECT, { ...conflicts, mergedIndexTree: undefined }, ID),
    ).toThrow(expect.objectContaining({ code: 'BRANCH_UPDATE_JOURNAL_CORRUPT' }));
    expect(() =>
      parseBranchUpdateJournal(PROJECT, { ...conflicts, plan: { ...plan, mergeCommit: M } }, ID),
    ).toThrow(expect.objectContaining({ code: 'BRANCH_UPDATE_JOURNAL_CORRUPT' }));
  });
});

describe('the progress of one update', () => {
  it('is its journal: not reserved, running, stopped by a restart, waiting and ended', async () => {
    // The full path: Windows can name the directory for temporary files in a short form.
    const stateRoot = await realpath(await mkdtemp(join(tmpdir(), 'branch-update-stage-')));
    const context = { project: { projectId: 'project-1', stateRoot } };
    // No workspace root and no Git: a read of anything but the journal would fail.
    const engine = { context } as unknown as SpecFlowEngine;
    const read = (specId = 'spec-a') =>
      readBranchUpdateProgress(engine, { specId, operationId: ID });
    const write = (journal: BranchUpdateJournal) =>
      publishReservedBranchUpdate(context as never, journal);
    const { conflicts: _, mergedIndexTree: __, ...started } = conflicts;
    const merging: BranchUpdateJournal = { ...started, stage: 'merge-initiated' };
    try {
      expect(await read()).toEqual({ operationId: ID, running: false });

      await mkdir(join(stateRoot, BRANCH_UPDATE_RELATIVE_DIR), { recursive: true });
      runningInProcess.add(ID);
      expect(await read()).toEqual({ operationId: ID, running: false });
      await write(merging);
      expect(await read()).toEqual({ operationId: ID, stage: 'merge-initiated', running: true });
      // Another Specification's update is not named.
      expect(await read('spec-b')).toEqual({ operationId: ID, running: false });
      await write(conflicts);
      expect(await read()).toEqual({ operationId: ID, stage: 'conflicts', running: false });

      // A new process: nothing runs, the stage before the stop stands.
      runningInProcess.delete(ID);
      await write(merging);
      expect(await read()).toEqual({ operationId: ID, stage: 'merge-initiated', running: false });

      const ended = { outcome: 'not-started' as const };
      await write(nextBranchUpdate(merging, 'aborted', ended, LATER));
      expect(await read()).toEqual({
        operationId: ID,
        stage: 'aborted',
        running: false,
        ...ended,
      });
    } finally {
      runningInProcess.delete(ID);
      await rm(stateRoot, { recursive: true, force: true, maxRetries: 5 });
    }
  });
});

describe('commit list record', () => {
  const attempt = ['Nevo-Action: attempt-commit', 'Nevo-Attempt: attempt-1', 'Nevo-Task: task-7'];

  it('links a Task to its Specification when the commit or the checkout names one', () => {
    expect(recordOf(attempt, ['spec-a']).task).toEqual({ taskId: 'task-7', specId: 'spec-a' });
    expect(recordOf([...attempt, 'Nevo-Spec: spec-b'], ['spec-a', 'spec-b']).task).toEqual({
      taskId: 'task-7',
      specId: 'spec-b',
    });
    expect(recordOf(attempt, ['spec-a', 'spec-b']).task).toEqual({ taskId: 'task-7' });
  });
});

describe('the runs a changed workflow stops', () => {
  it('names only the open runs that do not carry their definition', () => {
    const carrying = { ...record('requirements'), specId: SPEC };
    const { definition: _specification, ...specificationRun } = carrying.run;
    const task = runRecord('api');
    const { definition: _task, ...taskRun } = task.run;
    const snapshot = (specification: typeof carrying, tasks: (typeof task)[]) => ({
      specId: SPEC,
      specification: { value: specification, revision: 'r1' },
      runs: tasks.map((value) => ({ value, revision: 'r1' })),
    });
    const changed = new Set(['specification-standard', 'task-standard']);

    expect(runsStoppedBy(snapshot(carrying, [task]), changed)).toEqual([]);
    const earlier = snapshot({ ...carrying, run: specificationRun }, [
      { ...task, run: taskRun },
      {
        ...runRecord('done'),
        run: { ...taskRun, position: { state: 'terminal', outcome: 'completed' } },
      },
    ]);
    expect(runsStoppedBy(earlier, changed)).toMatchObject([
      { specId: SPEC, workflowId: 'specification-standard', state: 'ready', step: 'requirements' },
      { specId: SPEC, taskId: 'api', workflowId: 'task-standard' },
    ]);
    expect(runsStoppedBy(earlier, new Set(['another']))).toEqual([]);
  });
});
