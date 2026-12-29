// Integration (real projects, real Git): every operation that commits files commits the contents it
// checked, and nothing a person typed between the check and the commit, or discarded while the
// operation was stopped (ADR 0013). The write is forced at an exact point of the commit.
import { randomUUID } from 'node:crypto';
import { readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  changesIndex,
  clearCommitSeams,
  commitSeams,
  movesBranch,
  onceAt,
  stuckGit,
} from '../support/commit-seams';

vi.mock('../../src/version-control/commits/git-adapter', async (original) =>
  (await import('../support/commit-seams')).withCommitSeams(original),
);

import { executeGitMutation } from '../../src/git/mutation';
import { runQueueOnce } from '../../src/specs/documents/queue/worker';
import { QueueInterrupted } from '../../src/specs/documents/queue/types';
import { DocumentError } from '../../src/specs/document-rules/errors';
import { ManualCommitInterrupted } from '../../src/specs/manual-commit';
import {
  bootstrapProjectHome,
  createSpecificationForTesting as createSpecification,
  inspectCreateSpecification,
  installDefinitionsForTesting,
  installProjectDefinitions,
  type CreateSpecificationInput,
  type SpecFlowEngine,
} from '../../src/testing';
import {
  clockAfterBackoff,
  editNotesByHand,
  isolatedQueue,
  queueProject,
  queueSave,
  engineCommits,
  type QueueProject,
} from '../support/document-queue';
import { findDocumentChangeJournal } from '../../src/specs/documents/write/journal-store';
import { failure, removeTrackedRoots } from '../support/documents-fixture';
import { commitStaged, createGitTestProject, git } from '../support/git-project';
import {
  commitUncommitted,
  headCount,
  journalOf,
  ledgerRevisionOf,
  manualModeProject,
  recover,
  saveUncommitted,
  specPath,
} from '../support/manual-commit';
import { useSlowGitTestTimeouts } from '../support/platform';

useSlowGitTestTimeouts();

const roots: string[] = [];

afterEach(async () => {
  clearCommitSeams();
  await removeTrackedRoots();
  await Promise.all(
    roots
      .splice(0)
      .map((path) => rm(path, { recursive: true, force: true, maxRetries: 10, retryDelay: 250 })),
  );
});

const TYPED = 'a person typed this\n';
const inHead = (root: string, path: string): string => git(root, 'show', `HEAD:${path}`);
const onDisk = (root: string, path: string): Promise<string> => readFile(join(root, path), 'utf8');
const status = (root: string): string =>
  git(root, 'status', '--porcelain', '--untracked-files=all');
const staged = (root: string): string => git(root, 'diff', '--cached', '--name-only');

/** What `git restore` does when a person takes a file back to the last commit. */
const discard = (root: string, path: string): string =>
  git(root, 'restore', '--staged', '--worktree', '--', path);

describe('a manual commit', () => {
  it('commits what it checked and leaves a later edit uncommitted', async () => {
    const project = await manualModeProject();
    await saveUncommitted(project, 1, 'checked\n');
    onceAt('afterRecheck', () => editNotesByHand(project, 1, TYPED));

    const result = await commitUncommitted(project);

    expect(result.commit.state).toBe('committed');
    expect(inHead(project.root, specPath(1))).toBe('checked');
    expect(await onDisk(project.root, specPath(1))).toBe(TYPED);
    expect(staged(project.root)).toBe('');
    expect(status(project.root)).toBe(`M ${specPath(1)}`);
  });

  it('commits again on top of a commit a person made meanwhile', async () => {
    const project = await manualModeProject();
    await saveUncommitted(project, 1, 'checked\n');
    await editNotesByHand(project, 2, TYPED);
    const before = headCount(project);
    onceAt('afterRecheck', () => {
      git(project.root, 'add', specPath(2));
      commitStaged(project.root, 'mine');

      return Promise.resolve();
    });

    const result = await commitUncommitted(project);

    expect(result.commit.state).toBe('committed');
    expect(headCount(project)).toBe(before + 2);
    expect(git(project.root, 'log', '-1', '--format=%s', 'HEAD~1')).toBe('mine');
    expect(inHead(project.root, specPath(1))).toBe('checked');
    expect(inHead(project.root, specPath(2))).toBe(TYPED.trim());
    expect(status(project.root)).toBe('');
  });

  /** A manual commit that stopped at `seam` or hook, as when the Runtime dies there. */
  async function stopped(at: 'afterIndex' | 'afterCommit'): Promise<{
    readonly project: QueueProject;
    readonly operationId: string;
    readonly before: number;
  }> {
    const project = await manualModeProject();
    await saveUncommitted(project, 1, 'checked\n');
    const before = headCount(project);
    const operationId = randomUUID();
    const stop = () => Promise.reject(new ManualCommitInterrupted(at));
    if (at === 'afterIndex') {
      onceAt(at, stop);
    }

    const error = await failure(
      commitUncommitted(
        project,
        { operationId },
        at === 'afterCommit' ? { deps: { hooks: { afterCommit: stop } } } : {},
      ),
    );
    expect(error).toBeInstanceOf(ManualCommitInterrupted);
    expect((await journalOf(project, operationId))?.preparedCommit).toMatch(/^[0-9a-f]{40}$/u);

    return { project, operationId, before };
  }

  it('does not commit what a person discarded after it stopped before the branch moved', async () => {
    const { project, operationId, before } = await stopped('afterIndex');
    expect(headCount(project)).toBe(before);
    discard(project.root, specPath(1));

    const error = await failure(commitUncommitted(project, { operationId }));

    expect(error).toBeInstanceOf(DocumentError);
    expect(headCount(project)).toBe(before);
    expect(status(project.root)).toBe('');
  });

  it('commits when it stopped before the branch moved and nothing changed', async () => {
    const { project, operationId, before } = await stopped('afterIndex');

    const result = await commitUncommitted(project, { operationId });

    expect(result.commit.state).toBe('committed');
    expect(headCount(project)).toBe(before + 1);
    expect(status(project.root)).toBe('');
  });

  it('is complete when it landed, whatever happened to the file and the checkout since', async () => {
    const { project, operationId, before } = await stopped('afterCommit');
    const landed = git(project.root, 'rev-parse', 'HEAD');
    await editNotesByHand(project, 1, TYPED);
    git(project.root, 'checkout', '-q', '-b', 'elsewhere');

    const result = await commitUncommitted(project, { operationId });

    expect(result.commit).toMatchObject({ state: 'committed', sha: landed });
    expect(headCount(project)).toBe(before + 1);
    expect(await onDisk(project.root, specPath(1))).toBe(TYPED);
    expect(await ledgerRevisionOf(project)).toBeDefined();
  });
});

describe('the document queue', () => {
  const FLUSH = { flush: true } as const;

  it('commits what it checked and leaves a later edit uncommitted', async () => {
    const project = await queueProject();
    await queueSave(project, 1, 'checked\n');
    onceAt('afterRecheck', () => editNotesByHand(project, 1, TYPED));

    expect(await runQueueOnce(project.engine, isolatedQueue(), undefined, FLUSH)).toMatchObject({
      status: 'committed',
    });

    expect(inHead(project.root, specPath(1))).toBe('checked');
    expect(await onDisk(project.root, specPath(1))).toBe(TYPED);
    expect(staged(project.root)).toBe('');
  });

  it('commits later when a person committed meanwhile', async () => {
    const project = await queueProject();
    const id = await queueSave(project, 1, 'checked\n');
    await editNotesByHand(project, 2, TYPED);
    onceAt('afterRecheck', () => {
      git(project.root, 'add', specPath(2));
      commitStaged(project.root, 'mine');

      return Promise.resolve();
    });

    expect(await runQueueOnce(project.engine, isolatedQueue(), undefined, FLUSH)).toMatchObject({
      status: 'failed',
      outcome: 'requeued',
      reason: 'head-changed',
    });
    expect(staged(project.root)).toBe('');
    expect(
      await runQueueOnce(
        project.engine,
        isolatedQueue({ clock: clockAfterBackoff() }),
        undefined,
        FLUSH,
      ),
    ).toMatchObject({ status: 'committed', operationIds: [id] });
    expect(inHead(project.root, specPath(2))).toBe(TYPED.trim());
    expect(status(project.root)).toBe('');
  });

  it('does not commit what a person discarded after it stopped before the branch moved', async () => {
    const project = await queueProject();
    const id = await queueSave(project, 1, 'checked\n');
    const stop = new QueueInterrupted();
    onceAt('afterIndex', () => Promise.reject(stop));
    await expect(runQueueOnce(project.engine, isolatedQueue(), undefined, FLUSH)).rejects.toBe(
      stop,
    );
    discard(project.root, specPath(1));

    await runQueueOnce(project.engine, isolatedQueue(), undefined, FLUSH);

    expect(engineCommits(project)).toEqual([]);
    expect(await findDocumentChangeJournal(project.engine.context, id)).toMatchObject({
      stage: 'completed',
      outcome: 'not-applicable',
    });
    expect(status(project.root)).toBe('');
  });

  it('is complete when it landed, whatever happened to the file and the checkout since', async () => {
    const project = await queueProject();
    const id = await queueSave(project, 1, 'checked\n');
    const stop = new QueueInterrupted();
    await expect(
      runQueueOnce(
        project.engine,
        isolatedQueue({ hooks: { afterCommit: () => Promise.reject(stop) } }),
        undefined,
        FLUSH,
      ),
    ).rejects.toBe(stop);
    const landed = git(project.root, 'rev-parse', 'HEAD');
    await editNotesByHand(project, 1, TYPED);
    git(project.root, 'checkout', '-q', '-b', 'elsewhere');

    expect(await runQueueOnce(project.engine, isolatedQueue(), undefined, FLUSH)).toMatchObject({
      status: 'committed',
      sha: landed,
      operationIds: [id],
    });
    expect(await onDisk(project.root, specPath(1))).toBe(TYPED);
  });

  it('is complete when the Git that refreshed the index was killed and left its index.lock', async () => {
    const project = await queueProject();
    const id = await queueSave(project, 1, 'checked\n');
    const before = headCount(project);
    const lock = join(project.root, '.git/index.lock');
    commitSeams.mutate = async (cwd, args, options) => {
      if (!args.includes('--refresh')) {
        return executeGitMutation(cwd, args, options);
      }

      await writeFile(lock, '');

      return { exitCode: -1, stdout: '', stderr: '' };
    };

    const stop = new QueueInterrupted();
    await expect(
      runQueueOnce(
        project.engine,
        isolatedQueue({ hooks: { afterCommit: () => Promise.reject(stop) } }),
        undefined,
        FLUSH,
      ),
    ).rejects.toBe(stop);
    const landed = git(project.root, 'rev-parse', 'HEAD');
    await editNotesByHand(project, 1, TYPED);

    expect(await runQueueOnce(project.engine, isolatedQueue(), undefined, FLUSH)).toMatchObject({
      status: 'committed',
      sha: landed,
      operationIds: [id],
    });

    expect(headCount(project)).toBe(before + 1);
    expect(inHead(project.root, specPath(1))).toBe('checked');
    expect(staged(project.root)).toBe('');
    expect(await onDisk(project.root, specPath(1))).toBe(TYPED);
    await rm(lock);
    expect(status(project.root)).toBe(`M ${specPath(1)}`);
  });
});

async function engineProject(): Promise<{ root: string; engine: SpecFlowEngine }> {
  const root = await createGitTestProject('commit-window-', 'runtime: {}\ngit:\n  enabled: true\n');
  roots.push(root);

  return { root, engine: await bootstrapProjectHome(root) };
}

describe('the creation of a Specification', () => {
  const overview = 'specs/active/commit-window/overview.md';
  const input = (engine: SpecFlowEngine): CreateSpecificationInput => ({
    operationId: randomUUID(),
    title: 'Commit window',
    created: '2026-12-27',
    archetype: { id: 'minimal', version: 1 },
    target: { kind: 'existing', workspaceId: engine.workspace.workspaceId },
  });

  it('commits what it wrote and leaves a later edit uncommitted', async () => {
    const { root, engine } = await engineProject();
    await installDefinitionsForTesting(engine);
    const operation = input(engine);
    let written = '';
    onceAt('afterRecheck', async () => {
      written = await onDisk(root, overview);
      await writeFile(join(root, overview), TYPED);
    });

    await createSpecification(engine, operation);

    expect(written).not.toBe('');
    expect(inHead(root, overview)).toBe(written.trim());
    expect(await onDisk(root, overview)).toBe(TYPED);
    expect(status(root)).toBe(`M ${overview}`);
    expect((await inspectCreateSpecification(engine, operation.operationId))?.stage).toBe(
      'completed',
    );
  });

  it('resumes after its commit landed, although a file was edited since', async () => {
    const { root, engine } = await engineProject();
    await installDefinitionsForTesting(engine);
    const operation = input(engine);
    const crash = new Error('simulated crash');
    await expect(
      createSpecification(engine, operation, {
        afterEffect: (effect) => (effect === 'commit' ? Promise.reject(crash) : Promise.resolve()),
      }),
    ).rejects.toBe(crash);
    const landed = git(root, 'rev-parse', 'HEAD');
    await writeFile(join(root, overview), TYPED);

    await createSpecification(engine, operation, { resumeInterruptedOperation: true });

    expect(git(root, 'rev-parse', 'HEAD')).toBe(landed);
    expect(await onDisk(root, overview)).toBe(TYPED);
    expect(
      (await inspectCreateSpecification(engine, operation.operationId))?.commit?.commitSha,
    ).toBe(landed);
  });
});

describe('the installation of definitions', () => {
  it.each(['afterPreflight', 'afterRecheck'] as const)(
    'commits what it wrote and leaves a later edit uncommitted (%s)',
    async (seam) => {
      const { root, engine } = await engineProject();
      const path = '.nevo/definitions/workflow/task-standard.yaml';
      let written = '';
      onceAt(seam, async () => {
        written = await onDisk(root, path);
        await writeFile(join(root, path), TYPED);
      });

      const { commit } = await installProjectDefinitions(engine);

      expect(commit?.paths).toContain(path);
      expect(inHead(root, path)).toBe(written.trim());
      expect(await onDisk(root, path)).toBe(TYPED);
      expect(status(root)).toBe(`M ${path}`);
    },
  );
});

// Git may still change the index or the branch after the answer, so no operation says that nothing
// happened: each waits for a decision, and then commits once.
describe('a Git process that does not end after it was killed', () => {
  const steps = [
    { step: 'the update of the index', matches: changesIndex },
    { step: 'the move of the branch', matches: movesBranch },
  ];

  it.each(steps)('leaves a manual commit for recovery during $step', async ({ matches }) => {
    const project = await manualModeProject();
    await saveUncommitted(project, 1, 'checked\n');
    const before = headCount(project);
    const operationId = randomUUID();
    const stuck = stuckGit(matches);
    commitSeams.mutate = stuck.mutate;

    expect(await failure(commitUncommitted(project, { operationId }))).toMatchObject({
      code: 'MANUAL_COMMIT_RECOVERY_REQUIRED',
    });
    expect(await journalOf(project, operationId)).toMatchObject({
      stage: 'recovery-required',
      blockedBy: 'not-terminated',
    });

    await stuck.finish();
    clearCommitSeams();
    expect((await recover(project, operationId, 'resume')).commit.state).toBe('committed');
    expect(headCount(project)).toBe(before + 1);
    expect(inHead(project.root, specPath(1))).toBe('checked');
    expect(status(project.root)).toBe('');
  });

  it.each(steps)('leaves a document batch for recovery during $step', async ({ matches }) => {
    const project = await queueProject();
    const id = await queueSave(project, 1, 'checked\n');
    commitSeams.mutate = stuckGit(matches).mutate;

    expect(
      await runQueueOnce(project.engine, isolatedQueue(), undefined, { flush: true }),
    ).toMatchObject({ status: 'failed', outcome: 'recovery-required' });
    expect(await findDocumentChangeJournal(project.engine.context, id)).toMatchObject({
      stage: 'recovery-required',
      blockedBy: 'not-terminated',
    });
  });

  it.each(steps)('leaves a Create for its operator during $step', async ({ matches }) => {
    const { root, engine } = await engineProject();
    await installDefinitionsForTesting(engine);
    const before = git(root, 'rev-parse', 'HEAD');
    const operation: CreateSpecificationInput = {
      operationId: randomUUID(),
      title: 'Commit window',
      created: '2026-12-27',
      archetype: { id: 'minimal', version: 1 },
      target: { kind: 'existing', workspaceId: engine.workspace.workspaceId },
    };
    const stuck = stuckGit(matches);
    commitSeams.mutate = stuck.mutate;

    await expect(createSpecification(engine, operation)).rejects.toMatchObject({
      code: 'GIT_OPERATION_UNCERTAIN',
      reason: 'not-terminated',
    });
    expect((await inspectCreateSpecification(engine, operation.operationId))?.stage).toBe(
      'commit-writing',
    );

    await stuck.finish();
    clearCommitSeams();
    await createSpecification(engine, operation, { resumeInterruptedOperation: true });
    expect(git(root, 'rev-list', '--count', `${before}..HEAD`)).toBe('1');
    expect(status(root)).toBe('');
  });

  it.each(steps)('is no refusal of an installation of definitions during $step', async (at) => {
    const { engine } = await engineProject();
    commitSeams.mutate = stuckGit(at.matches).mutate;

    await expect(installProjectDefinitions(engine)).rejects.toMatchObject({
      code: 'GIT_OPERATION_UNCERTAIN',
      reason: 'not-terminated',
    });
  });
});
