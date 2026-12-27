// Integration (real project, real Git, automatic commits off): the one commit of an agent attempt
// (D15). One checkout for the file: the attempts' ledger entries and declared files, and other
// authors' ledger entries beside them.
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

import { afterAll, beforeAll, expect, it, vi } from 'vitest';

import {
  changesIndex,
  clearCommitSeams,
  commitSeams,
  onceAt,
  stuckGit,
} from '../support/commit-seams';

vi.mock('../../src/version-control/commits/git-adapter', async (original) =>
  (await import('../support/commit-seams')).withCommitSeams(original),
);

import { sha256Hex } from '../../src/hash';
import { recordLedgerEntries } from '../../src/specs/durable';
import { ManualCommitInterrupted } from '../../src/specs/manual-commit';
import { recoverManualCommitOperation } from '../../src/specs/documents/manual-commit';
import { readableAttemptCommitHolds } from '../../src/specs/documents/attempt-commit-hold';
import { pruneUncommitted, readUncommittedHold } from '../../src/specs/uncommitted';
import { commitAgentAttempt } from '../../src/workflow/agent/finalize/attempt-commit/run';
import { recoverAgentPostActions } from '../../src/workflow/agent/finalize/post-actions';
import {
  bootstrapProjectHome,
  createSpecificationForTesting,
  installProjectDefinitions,
  openAgentAttempts,
  openSpecFlowEngine,
  runAgentPostActions,
  retryAgentPostActions,
  withProjectControlLock,
  type AgentAttemptDependencies,
  type SpecFlowEngine,
} from '../../src/testing';
import {
  agentPostActionRunId,
  agentPostActionId,
  type AgentAttemptJournal,
} from '../../src/workflow/agent/journal/model';
import { commitStaged, createGitTestProject, git } from '../support/git-project';

const ATTEMPT_ID = '2a1d7b63-7b54-4d66-8e4f-2c8b6e3a9d02';
const INVOCATION = '3b2e8c74-8c65-4e77-9f5a-3d9c7f4bae03';
const AT = '2026-11-21T10:00:00.000Z';
const agent = { class: 'agent', details: { provider: 'claude', model: 'opus' } } as const;

let root: string;
let engine: SpecFlowEngine;
let dependencies: AgentAttemptDependencies;
let specId: string;
let directory: string;

async function put(path: string, content: string): Promise<string> {
  await mkdir(dirname(join(root, path)), { recursive: true });
  await writeFile(join(root, path), content);

  return sha256Hex(content);
}

/** A ledger entry of the Specification, made by the agent's Turn or (no `executionId`) by the owner. */
async function recorded(path: string, content: string, executionId?: string): Promise<void> {
  await record(path, await put(path, content), executionId);
}

async function record(path: string, postSha256: string | null, executionId?: string) {
  await recordLedgerEntries(
    engine.context,
    {
      projectId: engine.context.project.projectId,
      workspaceId: engine.workspace.workspaceId,
      workspaceRoot: root,
      owner: { kind: 'specification', id: specId },
    },
    {
      operationId: randomUUID(),
      reason: 'auto-commit-off',
      recordedAt: AT,
      paths: [{ path, postSha256 }],
      ...(executionId !== undefined ? { executionId } : {}),
      branch: git(root, 'branch', '--show-current'),
      head: git(root, 'rev-parse', 'HEAD'),
    },
  );
}

/** A finished attempt of `step` whose attempt commit waits, published in the local journal. */
async function finishedAttempt(
  attemptId: string,
  invocationId: string,
  step: string,
  declared: { readonly path: string; readonly sha256: string | null }[],
): Promise<AgentAttemptJournal> {
  const journal: AgentAttemptJournal = {
    version: 1,
    operationId: attemptId,
    subject: { kind: 'specification', specId },
    step,
    attempt: 1,
    actor: agent,
    workspaceId: engine.workspace.workspaceId,
    turns: [{ invocationId, turnId: 'turn-1', boundAt: AT, finalizedAt: AT }],
    proposal: {
      requestDigest: 'a'.repeat(64),
      invocationId,
      actor: agent,
      input: {},
      ...(declared.length > 0 ? { changes: { paths: declared.map((entry) => entry.path) } } : {}),
      transition: 'agreed',
      submittedAt: AT,
      state: 'finalized',
    },
    postActions: [
      {
        kind: 'attempt-commit',
        operationId: agentPostActionId(attemptId, 'attempt-commit'),
        stepTitle: 'Requirements',
        state: 'pending',
        declared,
      },
    ],
  };
  await withProjectControlLock(engine.context, () => dependencies.journal.publish(journal));

  return journal;
}

const commitsOf = (attemptId: string) =>
  git(root, 'log', '--format=%H', `--grep=Nevo-Attempt: ${attemptId}`).split('\n').filter(Boolean);

const dirty = () =>
  git(root, 'status', '--porcelain', '--untracked-files=all')
    .split('\n')
    .filter(Boolean)
    .map((line) => line.slice(3))
    .sort();

beforeAll(async () => {
  root = await createGitTestProject(
    'specflow-attempt-commit-',
    'runtime: {}\ngit:\n  enabled: true\n',
  );
  engine = await bootstrapProjectHome(root);
  await installProjectDefinitions(engine);
  const spec = await createSpecificationForTesting(engine, {
    operationId: randomUUID(),
    title: 'Attempt commit',
    created: '2026-11-21',
    archetype: { id: 'feature', version: 1 },
    target: { kind: 'existing', workspaceId: engine.workspace.workspaceId },
  });
  specId = spec.specId;
  directory = 'specs/active/' + spec.slug;
  await put('src/app.ts', 'export const app = 1;\n');
  git(root, 'add', '-A');
  commitStaged(root, 'fixture');

  const opened = await openAgentAttempts(engine);
  // The attempt's last Turn is settled (its finalize ran); its post action waits.
  dependencies = {
    ...opened,
    finalize: {
      ...opened.finalize,
      claim: () => Promise.resolve({ phase: 'settled' as const, workspace: engine.workspace }),
    },
  };
}, 600_000);

afterAll(async () => {
  await rm(root, { recursive: true, force: true, maxRetries: 6, retryDelay: 250 });
});

it('commits exactly the attempt, refuses a file edited after publication, and commits once on retry', async () => {
  const notes = `${directory}/notes.md`;
  const foreign = `${directory}/owner.md`;
  await recorded(notes, '# Notes by the agent\n', INVOCATION);
  await recorded(foreign, '# The owner wrote this\n');
  const published = await put('src/app.ts', 'export const app = 2;\n');
  await finishedAttempt(ATTEMPT_ID, INVOCATION, 'requirements', [
    { path: 'src/app.ts', sha256: published },
  ]);
  const head = git(root, 'rev-parse', 'HEAD');

  // Someone edits the declared file after the step was published: nothing is committed.
  await put('src/app.ts', 'export const app = 3;\n');
  const [refused] = await runAgentPostActions(dependencies, ATTEMPT_ID);
  expect(refused).toMatchObject({
    action: 'attempt-commit',
    status: 'failed',
    code: 'MANUAL_COMMIT_CONFLICT',
  });
  expect(git(root, 'rev-parse', 'HEAD')).toBe(head);
  expect((await dependencies.journal.read(ATTEMPT_ID))?.postActions?.[0]).toMatchObject({
    state: 'failed',
    runs: 1,
  });

  // Close lists the attempt's files under the attempt (retry the attempt commit), its declared
  // files included, and the owner's apart.
  const workspaceId = engine.workspace.workspaceId;
  const hold = await readUncommittedHold(
    engine,
    workspaceId,
    undefined,
    await readableAttemptCommitHolds(engine, workspaceId),
  );
  expect(hold?.attempts).toEqual([
    expect.objectContaining({
      attemptId: ATTEMPT_ID,
      step: 'requirements',
      attempt: 1,
      code: 'MANUAL_COMMIT_CONFLICT',
      paths: [notes, 'src/app.ts'],
      count: 2,
    }),
  ]);
  expect(hold?.owners.flatMap((owner) => owner.paths)).toEqual([foreign]);

  // The content is the agent's again: the retry commits the attempt, and only it, once.
  await writeFile(join(root, 'src/app.ts'), 'export const app = 2;\n');
  const [committed] = await retryAgentPostActions(dependencies, ATTEMPT_ID);
  expect(committed).toMatchObject({ action: 'attempt-commit', status: 'completed' });
  expect(git(root, 'show', '--name-only', '--format=', 'HEAD').split('\n').sort()).toEqual(
    ['src/app.ts', notes].sort(),
  );
  expect(git(root, 'rev-parse', 'HEAD~1')).toBe(head);
  const message = git(root, 'log', '-1', '--format=%B');
  expect(message.split('\n')[0]).toMatch(
    /^spec\(specification\): Requirements \(attempt 1\) by agent in /u,
  );
  expect(message).toContain(`Nevo-Attempt: ${ATTEMPT_ID}`);
  expect(message).toContain('Nevo-Step: requirements#1');
  expect(dirty()).toEqual([foreign]);
  expect(await readFile(join(root, foreign), 'utf8')).toBe('# The owner wrote this\n');

  expect(await retryAgentPostActions(dependencies, ATTEMPT_ID)).toEqual([]);
  expect(commitsOf(ATTEMPT_ID)).toHaveLength(1);
}, 600_000);

it('commits a file the attempt saved more than 50 times and a declared rename, once across a crash', async () => {
  const attemptId = '5d4e0a96-ae87-4b99-9c7c-5fbec16dc106';
  const invocation = '6e5f1ba7-bf98-4caa-8d8d-6acfd27ed207';
  const saved = `${directory}/design.md`;
  const other = `${directory}/other.md`;
  for (let save = 1; save <= 52; save += 1) {
    await recorded(saved, `# Design, save ${String(save)}\n`, invocation);
    // Another author's file, truncated too, elsewhere in the ledger: it does not block the commit.
    await recorded(other, `# Other, save ${String(save)}\n`);
  }

  git(root, 'mv', 'src/app.ts', 'src/main.ts');
  const renamed = sha256Hex('export const app = 2;\n');
  const journal = await finishedAttempt(attemptId, invocation, 'design', [
    { path: 'src/app.ts', sha256: null },
    { path: 'src/main.ts', sha256: renamed },
  ]);
  const head = git(root, 'rev-parse', 'HEAD');

  // The process stops once the commit exists and the ledger is pruned, before its run is recorded.
  const [stopped] = await commitAgentAttempt(engine, journal, journal.postActions![0]!, {
    deps: {
      hooks: {
        afterCompleted: () => Promise.reject(new ManualCommitInterrupted('completion')),
      },
    },
  });
  expect(stopped).toMatchObject({ status: 'failed' });
  const sha = git(root, 'rev-parse', 'HEAD');
  expect(git(root, 'rev-parse', 'HEAD~1')).toBe(head);

  // The restart runs the same operation: it reports that commit and makes no second one.
  const [resumed] = await runAgentPostActions(dependencies, attemptId);
  expect(resumed).toMatchObject({ status: 'completed', commit: { sha } });
  expect(commitsOf(attemptId)).toEqual([sha]);
  expect(git(root, 'show', '--name-status', '--format=', 'HEAD').split('\n').sort()).toEqual(
    ['A\t' + saved, 'R100\tsrc/app.ts\tsrc/main.ts'].sort(),
  );
  expect(dirty()).toEqual([`${directory}/owner.md`, other].sort());
}, 600_000);

it('refuses a file the attempt changed together with someone else, naming it', async () => {
  const attemptId = '7f6a2cb8-c0a9-4dbb-9e9e-7bd0e38fe308';
  const invocation = '807b3dc9-d1ba-4ecc-8f0f-8ce1f49a0409';
  const shared = `${directory}/shared.md`;
  await recorded(shared, '# Shared, by the owner\n');
  await recorded(shared, '# Shared, then by the agent\n', invocation);
  await finishedAttempt(attemptId, invocation, 'review', []);
  const head = git(root, 'rev-parse', 'HEAD');

  const [refused] = await runAgentPostActions(dependencies, attemptId);
  expect(refused).toMatchObject({
    status: 'failed',
    code: 'ATTEMPT_COMMIT_MIXED_AUTHORS',
    message: expect.stringContaining(shared) as string,
  });
  expect(git(root, 'rev-parse', 'HEAD')).toBe(head);
}, 600_000);

/** Git as a person runs it: with an identity, no editor, and allowed to stop at a conflict. */
const byHand = (...args: string[]): string => {
  try {
    return git(
      root,
      ...['-c', 'user.name=Owner', '-c', 'user.email=owner@example.invalid'],
      ...['-c', 'core.editor=true', ...args],
    );
  } catch {
    return 'stopped';
  }
};

const commitAll = (message: string, ...paths: string[]) => {
  git(root, 'add', '--', ...paths);
  byHand('commit', '-qm', message, '--', ...paths);
};

let scenario = 0;

/**
 * A finished attempt with a document SpecFlow saved and a file it changed (`fresh`: added), and a
 * branch `side` whose one commit conflicts with the current branch in `conflict`, a file of neither.
 */
async function finishedBesideConflict({ fresh = false } = {}) {
  scenario += 1;
  const name = `operation-${String(scenario)}`;
  const branch = git(root, 'branch', '--show-current');
  const conflict = `${name}/conflict.txt`;
  const file = `src/${name}.ts`;
  const document = `${directory}/${name}.md`;
  await put(conflict, 'base\n');
  await put(`${name}/kept.txt`, 'base\n');
  if (!fresh) {
    await put(file, 'export const agent = 0;\n');
  }

  commitAll('base', name, ...(fresh ? [] : [file]));
  byHand('switch', '-q', '-c', `${name}-side`);
  await put(conflict, 'side\n');
  commitAll('side', conflict);
  byHand('switch', '-q', branch);
  await put(conflict, 'ours\n');
  commitAll('ours', conflict);

  const [attemptId, invocationId] = [randomUUID(), randomUUID()];
  await recorded(document, `# ${name}\n`, invocationId);
  const sha256 = await put(file, 'export const agent = 1;\n');
  await finishedAttempt(attemptId, invocationId, name, [{ path: file, sha256 }]);
  const action = async () => {
    const journal =
      (await dependencies.journal.read(attemptId)) ?? raise(`No journal of ${attemptId}`);

    return journal.postActions![0]!;
  };

  return {
    attemptId,
    name,
    side: `${name}-side`,
    branch,
    conflict,
    file,
    document,
    action,
    run: () => runAgentPostActions(dependencies, attemptId),
    /** The person resolves the conflict and ends the operation with `args`. */
    async resolve(...args: string[]) {
      await put(conflict, 'resolved by the owner\n');
      git(root, 'add', '--', conflict);
      byHand(...args);
    },
  };
}

const raise = (message: string): never => {
  throw new Error(message);
};

type Waiting = Awaited<ReturnType<typeof finishedBesideConflict>>;

const filesOf = (commit: string) =>
  git(root, 'show', '--name-only', '--format=', commit).split('\n').sort();

async function expectWaiting({ run, action, file, document, attemptId }: Waiting) {
  const head = git(root, 'rev-parse', 'HEAD');
  expect(await run()).toEqual([]);
  const waiting = await action();
  expect(waiting).toMatchObject({
    state: 'pending',
    declared: [{ path: file }],
    waited: { saved: [{ path: document }] },
  });
  expect(waiting.runs).toBeUndefined();
  expect(git(root, 'rev-parse', 'HEAD')).toBe(head);
  expect(commitsOf(attemptId)).toEqual([]);

  return waiting.waited!;
}

it.each([
  { what: 'merge', start: ['merge'], end: ['commit', '--no-edit'] },
  { what: 'cherry-pick', start: ['cherry-pick'], end: ['cherry-pick', '--continue'] },
  { what: 'revert', start: ['revert'], end: ['revert', '--continue'] },
  {
    what: 'rebase beside new files',
    start: ['rebase'],
    end: ['rebase', '--continue'],
    fresh: true,
  },
  { what: 'rebase --autostash', start: ['rebase', '--autostash'], end: ['rebase', '--continue'] },
])(
  'waits for an unfinished $what, then commits the same operation once',
  async ({ start, end, fresh = false }) => {
    const waiting = await finishedBesideConflict({ fresh });
    const { attemptId, conflict, file, document, name, side, run } = waiting;
    byHand(...start, side);
    await expectWaiting(waiting);

    // A new process finds it waiting too: nothing of it is in memory.
    const reopened = await openAgentAttempts(await openSpecFlowEngine({ cwd: root }));
    const told: string[] = [];
    const afterRestart = await recoverAgentPostActions({
      ...reopened,
      finalize: {
        ...reopened.finalize,
        claim: (id) => dependencies.finalize.claim(id),
        commitWaits: (id) => told.push(id),
      },
    });
    expect(afterRestart.recovered).toContainEqual({ attemptId, postActions: [] });
    expect(told).toEqual([attemptId]);

    await waiting.resolve(...end);
    expect(git(root, 'show', `HEAD:${conflict}`)).toBe('resolved by the owner');
    const head = git(root, 'rev-parse', 'HEAD');
    // What the owner has not committed stays theirs, staged or not.
    await put(`${name}/kept.txt`, 'edited by the owner\n');
    await put(`${name}/staged.txt`, 'staged by the owner\n');
    git(root, 'add', '--', `${name}/staged.txt`);

    const [committed] = await run();
    expect(committed).toMatchObject({ action: 'attempt-commit', status: 'completed' });
    expect(git(root, 'rev-parse', 'HEAD~1')).toBe(head);
    expect(filesOf('HEAD')).toEqual([document, file].sort());
    expect(git(root, 'log', '-1', '--format=%B')).toContain(
      `Nevo-Operation: ${agentPostActionId(attemptId, 'attempt-commit')}`,
    );
    expect(git(root, 'diff', '--name-only')).toBe(`${name}/kept.txt`);
    expect(git(root, 'diff', '--cached', '--name-only')).toBe(`${name}/staged.txt`);
    expect(await run()).toEqual([]);
    expect(commitsOf(attemptId)).toHaveLength(1);
    commitAll('owner', name);
  },
  600_000,
);

it('commits after an abort, and a second operation before that changes nothing of it', async () => {
  const waiting = await finishedBesideConflict();
  byHand('merge', waiting.side);
  const waited = await expectWaiting(waiting);
  byHand('merge', '--abort');
  byHand('cherry-pick', waiting.side);
  expect(await expectWaiting(waiting)).toEqual(waited);
  byHand('cherry-pick', '--abort');

  expect(await waiting.run()).toMatchObject([{ status: 'completed' }]);
  expect(filesOf('HEAD')).toEqual([waiting.document, waiting.file].sort());
  expect(commitsOf(waiting.attemptId)).toHaveLength(1);
}, 600_000);

it.each([
  {
    what: "the owner edited the agent's file",
    change: ({ file }: Waiting) => put(file, 'export const agent = 2;\n'),
  },
  {
    what: "HEAD has another version under the agent's content",
    change: async ({ file }: Waiting) => {
      await put(file, 'export const agent = 3;\n');
      commitAll('another version', file);
      await put(file, 'export const agent = 1;\n');
    },
  },
  {
    what: 'the checkout is on another branch',
    change: ({ name }: Waiting) => Promise.resolve(byHand('switch', '-q', '-c', `${name}-other`)),
    code: 'ATTEMPT_COMMIT_BRANCH_CHANGED',
  },
])(
  'leaves the commit to the owner when $what',
  async ({ change, code }) => {
    const waiting = await finishedBesideConflict();
    byHand('merge', waiting.side);
    await expectWaiting(waiting);
    await waiting.resolve('commit', '--no-edit');
    await change(waiting);
    const head = git(root, 'rev-parse', 'HEAD');

    const [refused] = await waiting.run();
    expect(refused).toMatchObject({ status: 'failed', code: code ?? 'MANUAL_COMMIT_CONFLICT' });
    if (code === undefined) {
      expect(refused).toMatchObject({ message: expect.stringContaining(waiting.file) as string });
    }

    expect((await waiting.action()).state).toBe('failed');
    expect(git(root, 'rev-parse', 'HEAD')).toBe(head);
    expect(await waiting.run()).toEqual([]);
    byHand('switch', '-q', waiting.branch);
    commitAll('owner', waiting.file, waiting.document);
  },
  600_000,
);

it("notices the agent's files that an abort took away", async () => {
  const waiting = await finishedBesideConflict();
  byHand('merge', waiting.side);
  await expectWaiting(waiting);
  git(root, 'add', '-A');
  byHand('merge', '--abort');
  expect(dirty()).toEqual([]);
  await pruneUncommitted(engine);

  const [refused] = await waiting.run();
  expect(refused).toMatchObject({ status: 'failed', code: 'MANUAL_COMMIT_CONFLICT' });
  expect(refused).toMatchObject({ message: expect.stringContaining(waiting.document) as string });
  expect(commitsOf(waiting.attemptId)).toEqual([]);
}, 600_000);

it.each([{ edited: false }, { edited: true }])(
  "makes no second commit of files the owner's merge commit holds (edited: $edited)",
  async ({ edited }) => {
    const waiting = await finishedBesideConflict();
    byHand('merge', waiting.side);
    await expectWaiting(waiting);
    if (edited) {
      await put(waiting.file, 'export const agent = 2;\n');
    }

    git(root, 'add', '--', waiting.file, waiting.document);
    await waiting.resolve('commit', '--no-edit');
    const head = git(root, 'rev-parse', 'HEAD');

    const [first] = await waiting.run();
    if (edited) {
      // Only the owner can say that the commit with their change is the one meant.
      expect(first).toMatchObject({ status: 'failed', code: 'MANUAL_COMMIT_CONFLICT' });
      expect(await retryAgentPostActions(dependencies, waiting.attemptId)).toMatchObject([
        { status: 'skipped', reason: 'nothing-to-commit' },
      ]);
    } else {
      expect(first?.status).not.toBe('failed');
    }

    expect((await waiting.action()).state).toBe('done');
    expect(git(root, 'rev-parse', 'HEAD')).toBe(head);
  },
  600_000,
);

it('reports the commit a crash left unrecorded, also when an operation started before the restart', async () => {
  const waiting = await finishedBesideConflict();
  const journal = (await dependencies.journal.read(waiting.attemptId))!;
  await commitAgentAttempt(engine, journal, journal.postActions![0]!, {
    deps: {
      hooks: { afterCompleted: () => Promise.reject(new ManualCommitInterrupted('completion')) },
    },
  });
  const sha = git(root, 'rev-parse', 'HEAD');
  byHand('merge', waiting.side);
  expect(await waiting.run()).toEqual([]);
  await waiting.resolve('commit', '--no-edit');

  expect(await waiting.run()).toMatchObject([{ status: 'completed', commit: { sha } }]);
  expect(commitsOf(waiting.attemptId)).toEqual([sha]);
}, 600_000);

it('commits the files as the agent left them, not what a person typed during the commit', async () => {
  const attemptId = '6d0c7a52-41b7-4b0e-9a55-3f4b1f0f6c11';
  const files = { 'src/window.ts': 'by the agent\n', [`${directory}/window.md`]: 'agent notes\n' };
  const invocation = '0b4f7d1e-7f8f-4c36-8a1c-5e0a8f5f7d22';
  await recorded(`${directory}/window.md`, files[`${directory}/window.md`]!, invocation);
  const sha256 = await put('src/window.ts', files['src/window.ts']);
  await finishedAttempt(attemptId, invocation, 'window', [{ path: 'src/window.ts', sha256 }]);
  onceAt('afterRecheck', async () => {
    for (const path of Object.keys(files)) {
      await put(path, 'typed by a person\n');
    }
  });

  expect(await runAgentPostActions(dependencies, attemptId)).toMatchObject([
    { status: 'completed' },
  ]);

  for (const [path, content] of Object.entries(files)) {
    expect(git(root, 'show', `HEAD:${path}`)).toBe(content.trim());
    expect(await readFile(join(root, path), 'utf8')).toBe('typed by a person\n');
  }

  expect(git(root, 'diff', '--cached', '--name-only')).toBe('');
}, 600_000);

it('does not call the commit refused while a Git process may still change the index', async () => {
  const attemptId = '5e8b0c1d-6a72-4c0f-8d3b-94a1f7c2be35';
  const invocation = 'c7d2f3a4-1b5e-4f60-9a7c-2e8d4b6f0a19';
  const sha256 = await put('src/stuck.ts', 'by the agent\n');
  await finishedAttempt(attemptId, invocation, 'stuck', [{ path: 'src/stuck.ts', sha256 }]);
  const stuck = stuckGit(changesIndex);
  commitSeams.mutate = stuck.mutate;

  const operationId = agentPostActionRunId(
    (await dependencies.journal.read(attemptId))!.postActions![0]!,
  );

  expect(await runAgentPostActions(dependencies, attemptId)).toMatchObject([
    { status: 'failed', code: 'MANUAL_COMMIT_RECOVERY_REQUIRED' },
  ]);

  // The operator resumes it once Git is gone; a retry of the attempt's commit has nothing left to do.
  await stuck.finish();
  clearCommitSeams();
  expect(await recoverManualCommitOperation(engine, operationId, 'resume')).toMatchObject({
    commit: { state: 'committed', sha: git(root, 'rev-parse', 'HEAD') },
  });
  expect(await retryAgentPostActions(dependencies, attemptId)).toMatchObject([
    { status: 'completed' },
  ]);
  expect(commitsOf(attemptId)).toHaveLength(1);
}, 600_000);

it("reports and records Git's own message when Git refuses the commit", async () => {
  const attemptId = '917c4dda-e2cb-4fdd-8a1a-9df205a5a510';
  const invocation = 'a28d5eeb-f3dc-4aee-9b2b-ae0316b6b611';
  // A required clean filter that fails: Git refuses the content on every platform.
  git(root, 'config', 'filter.broken.clean', 'echo token=abc123 >&2; false');
  git(root, 'config', 'filter.broken.required', 'true');
  await writeFile(join(root, '.git/info/attributes'), 'src/refused.ts filter=broken\n');
  const sha256 = await put('src/refused.ts', 'export const refused = 1;\n');
  await finishedAttempt(attemptId, invocation, 'refused', [{ path: 'src/refused.ts', sha256 }]);
  const head = git(root, 'rev-parse', 'HEAD');

  const [refused] = await runAgentPostActions(dependencies, attemptId);

  expect(git(root, 'rev-parse', 'HEAD')).toBe(head);
  expect(refused).toMatchObject({
    status: 'failed',
    code: 'COMMIT_BLOCKED',
    gitMessage: expect.stringContaining("'src/refused.ts': clean filter failed") as string,
  });
  const recorded = (await dependencies.journal.read(attemptId))?.postActions?.[0]?.outcomes?.[0];
  expect(recorded?.gitMessage).toContain("'src/refused.ts': clean filter failed");
  // Never the filter's name, what it printed, nor the checkout's folder.
  expect(JSON.stringify([refused, recorded])).not.toMatch(
    /broken|abc123|specflow-attempt-commit-/u,
  );
}, 600_000);
