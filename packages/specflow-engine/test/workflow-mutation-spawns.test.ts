import { subscribe, unsubscribe } from 'node:diagnostics_channel';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import {
  bindSpecToWorkspace,
  bootstrapProjectHome,
  createSpecificationForTesting,
  createTask,
  discoverSpecifications,
  finishStep,
  installProjectDefinitions,
  openWorkflow,
  resolveSpecification,
  startSpecificationExecution,
  updateWorkspaceRegistry,
  type SpecFlowEngine,
} from '../src/testing';
import type { WorkflowPostActions } from '../src/workflow/operations/post-actions';
import { commitStaged, createGitTestProject, git } from './support/git-project';

const roots: string[] = [];
afterEach(async () => {
  for (const root of roots.splice(0).reverse()) {
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 250 });
  }
});

async function countGit<T>(work: () => Promise<T>): Promise<{ result: T; spawns: string[][] }> {
  const spawns: string[][] = [];
  const listener = (message: unknown): void => {
    spawns.push([...(message as { args: readonly string[] }).args]);
  };

  subscribe('nevo.specflow.engine.git-process', listener);
  try {
    return { result: await work(), spawns };
  } finally {
    unsubscribe('nevo.specflow.engine.git-process', listener);
  }
}

const worktreeLists = (spawns: string[][]) =>
  spawns.filter((args) => args[0] === 'worktree' && args[1] === 'list').length;

const owner = { class: 'human', details: { actorId: 'local:owner', trust: 'local' } } as const;

/** Auto-commit off (the default), a Specification in a managed linked worktree. */
async function linkedSpecification() {
  const root = await createGitTestProject(
    'specflow-mutation-spawns-',
    'runtime: {}\ngit:\n  enabled: true\n',
  );
  roots.push(root);
  const engine = await bootstrapProjectHome(root);
  await installProjectDefinitions(engine);
  const spec = await createSpecificationForTesting(engine, {
    operationId: randomUUID(),
    title: 'Budget',
    created: '2026-11-15',
    archetype: { id: 'feature', version: 1 },
    target: { kind: 'new-worktree', baseRef: 'HEAD' },
  });
  roots.push(dirname(spec.workspaceRoot));
  git(spec.workspaceRoot, 'add', '--', 'specs/active/' + spec.slug);
  commitStaged(spec.workspaceRoot, 'commit authored specification');

  return { engine, spec };
}

describe('workflow mutation Git process budget (per operation)', () => {
  it('proves the Project Home once per mutation, not once per Specification lookup', async () => {
    const { engine, spec } = await linkedSpecification();
    const workflow = await openWorkflow(engine);

    const start = await countGit(() =>
      startSpecificationExecution(workflow, {
        specId: spec.specId,
        archetype: 'feature',
        actor: owner,
      }),
    );
    if (start.result.kind === 'terminal') {
      throw new Error('The Specification run did not start.');
    }

    const { step, attempt } = start.result.context;

    const task = await countGit(() =>
      createTask(workflow, {
        specId: spec.specId,
        taskId: 'docs',
        title: 'Document it',
        type: 'implementation',
        actor: owner,
      }),
    );
    const finish = await countGit(() =>
      finishStep(workflow, {
        subject: { kind: 'specification', specId: spec.specId },
        step: step.id,
        attempt,
        input: {},
        actor: owner,
      }),
    );

    // Before: every Specification lookup resolved the Project Home again (start 82, create 182,
    // finish 180 spawns). Now one resolution per operation: the lock admission's.
    expect(worktreeLists(start.spawns)).toBe(1);
    expect(worktreeLists(task.spawns)).toBe(1);
    // The finish and its post action (each stage of the manual commit takes the lock) are one operation.
    expect(worktreeLists(finish.spawns)).toBe(1);
    expect(finish.result.postActions).toMatchObject([
      { action: 'commit-execution-state', status: 'completed' },
    ]);
    expect(start.spawns.length).toBeLessThanOrEqual(7);
    expect(task.spawns.length).toBeLessThanOrEqual(7);
    // The manual commit of the execution state is ~30 of these (preflight, commit, evidence),
    // including one `ls-files --eol` per working-blob read for the text=auto CRLF check (#351).
    expect(finish.spawns.length).toBeLessThanOrEqual(40);
  }, 240_000);

  it('proves the repository once per Create journal step, not once per check', async () => {
    const { engine } = await linkedSpecification();

    const create = await countGit(() =>
      createSpecificationForTesting(engine, {
        operationId: randomUUID(),
        title: 'Second',
        created: '2026-11-15',
        archetype: { id: 'feature', version: 1 },
        target: { kind: 'new-worktree', baseRef: 'HEAD' },
      }),
    );
    roots.push(dirname(create.result.workspaceRoot));

    // Before: each check of a step proved the Project Home again (349 processes, 56 resolutions).
    // Now about 200 / 47: what remains is one proof per step (the prepared commit is one) and per lock
    // admission, and the repository reads the steps need.
    expect(create.spawns.length).toBeLessThanOrEqual(205);
    expect(worktreeLists(create.spawns)).toBeLessThanOrEqual(47);
  }, 240_000);

  it('proves each checkout once per Specification lookup, also outside an operation', async () => {
    const { engine, spec } = await linkedSpecification();

    const lookup = await countGit(() => resolveSpecification(engine, spec.specId));
    // Before: the registry read, the workspace inspection and the final registry re-read each
    // proved the Project Home again.
    expect(worktreeLists(lookup.spawns)).toBe(1);

    const oneLinked = await countGit(() => discoverSpecifications(engine));
    const other = await createSpecificationForTesting(engine, {
      operationId: randomUUID(),
      title: 'Second',
      created: '2026-11-15',
      archetype: { id: 'feature', version: 1 },
      target: { kind: 'new-worktree', baseRef: 'HEAD' },
    });
    roots.push(dirname(other.workspaceRoot));
    const twoLinked = await countGit(() => discoverSpecifications(engine));

    expect(worktreeLists(twoLinked.spawns)).toBe(1);
    // One more linked checkout: its own identity (one `rev-parse`) and identity marker ignore rule
    // (before: a full Project Home resolution of its own).
    expect(twoLinked.spawns.length - oneLinked.spawns.length).toBeLessThanOrEqual(2);
  }, 240_000);

  // A checkout that changes between the finish's lock section and its commit's lock sections is
  // verified again, whether or not the Project Home evidence the lock pins moved with it.
  it.each([
    ['its identity marker loses its ignore rule (the home evidence stays the same)', false],
    [
      'its identity marker loses its ignore rule and its .git file is replaced (the home evidence moves)',
      true,
    ],
  ])(
    'refuses the finish commit into a checkout when %s',
    async (_, replaceGitFile) => {
      const { engine, spec } = await linkedSpecification();
      const opened = await openWorkflow(engine);
      const started = await startSpecificationExecution(opened, {
        specId: spec.specId,
        archetype: 'feature',
        actor: owner,
      });
      if (started.kind === 'terminal') {
        throw new Error('The Specification run did not start.');
      }

      const head = git(spec.workspaceRoot, 'rev-parse', 'HEAD');
      // Between the finish's own lock section and its post action (the manual commit).
      const workflow = {
        ...opened,
        postActions: {
          async afterStepFinished(event: Parameters<WorkflowPostActions['afterStepFinished']>[0]) {
            // The checkout's own ignore rules no longer protect its identity marker: only the
            // checkout verification sees it (the commit's own checks look at what it commits).
            await writeFile(join(spec.workspaceRoot, '.gitignore'), '');
            if (replaceGitFile) {
              const dotGit = join(spec.workspaceRoot, '.git');
              const content = await readFile(dotGit);
              await rm(dotGit);
              await writeFile(dotGit, content);
            }

            return opened.postActions!.afterStepFinished(event);
          },
        },
      };

      const finished = await finishStep(workflow, {
        subject: { kind: 'specification', specId: spec.specId },
        step: started.context.step.id,
        attempt: started.context.attempt,
        input: {},
        actor: owner,
      });

      expect(finished.postActions).toMatchObject([
        {
          action: 'commit-execution-state',
          status: 'failed',
          code: 'REGISTRY_WORKSPACE_MISMATCH',
        },
      ]);
      const [post] = finished.postActions ?? [];
      expect(post?.status === 'failed' ? post.message : '').toMatch(/ignore rules/u);
      expect(git(spec.workspaceRoot, 'rev-parse', 'HEAD')).toBe(head);
    },
    240_000,
  );
});

describe('verification reused within one lookup or operation', () => {
  it('refuses a lookup whose registry binding changed during its own scan', async () => {
    const { engine, spec } = await linkedSpecification();
    const workspaceId = (await engine.readRegistry()).workspaces.find(
      (workspace) => workspace.root === spec.workspaceRoot,
    )!.workspaceId;
    let reads = 0;
    const racing: SpecFlowEngine = {
      ...engine,
      async readRegistry() {
        const snapshot = await engine.readRegistry();
        reads++;
        if (reads === 1) {
          // Another writer changes the bindings while this lookup scans the checkouts.
          await updateWorkspaceRegistry(engine.context, (registry) =>
            bindSpecToWorkspace(registry, randomUUID(), workspaceId),
          );
        }

        return snapshot;
      },
    };

    await expect(resolveSpecification(racing, spec.specId)).rejects.toMatchObject({
      code: 'SPEC_CONFLICT',
    });
  }, 240_000);

  it('re-verifies a checkout changed outside the operation at its next lock admission', async () => {
    const { engine, spec } = await linkedSpecification();
    const workflow = await openWorkflow(engine);

    await workflow.operation!(async () => {
      // A lookup before the lock proves the checkout for this operation.
      await resolveSpecification(engine, spec.specId);
      // Its identity marker is no longer ignored (an external change to the checkout).
      await writeFile(join(spec.workspaceRoot, '.gitignore'), '');

      // The lock admission verifies every checkout again: the start refuses.
      await expect(
        startSpecificationExecution(workflow, {
          specId: spec.specId,
          archetype: 'feature',
          actor: owner,
        }),
      ).rejects.toThrow(/ignore rules/u);
    });
    // The checkout stays refused by a later lookup (a continuation that outlives the operation is
    // covered by request-verification-memo.test.ts).
    await expect(resolveSpecification(engine, spec.specId)).rejects.toThrow(/ignore rules/u);
  }, 240_000);

  it('refuses Create when an external excludes file stops ignoring .nevo/local/ between journal steps (HomeProof unchanged)', async () => {
    const root = await createGitTestProject(
      'specflow-create-excludes-',
      'runtime: {}\ngit:\n  enabled: true\n',
    );
    const excludesDir = root + '-excludes';
    roots.push(root, root + '-worktrees', excludesDir);
    await mkdir(excludesDir, { recursive: true });
    const excludesFile = join(excludesDir, 'external-excludes.gitignore');
    await writeFile(excludesFile, '.nevo/local/\n');
    git(root, 'config', '--local', 'core.excludesFile', excludesFile);
    await writeFile(join(root, '.gitignore'), '');
    git(root, 'add', '.gitignore');
    git(
      root,
      '-c',
      'user.name=SpecFlow Test',
      '-c',
      'user.email=specflow@example.invalid',
      'commit',
      '-qm',
      'rely on external excludesFile',
    );

    const engine = await bootstrapProjectHome(root);

    await expect(
      createSpecificationForTesting(
        engine,
        {
          operationId: randomUUID(),
          title: 'ExternalExcludesChanged',
          created: '2026-10-20',
          archetype: { id: 'minimal', version: 1 },
          target: { kind: 'new-worktree', baseRef: 'HEAD' },
        },
        {
          afterEffect: async (stage) => {
            if (stage === 'manifest') {
              await writeFile(excludesFile, '');
            }
          },
        },
      ),
    ).rejects.toThrow(/revalidated|CONTROL_LOCK_INVALID_HOME|not Git-ignored/u);
  }, 240_000);
});
