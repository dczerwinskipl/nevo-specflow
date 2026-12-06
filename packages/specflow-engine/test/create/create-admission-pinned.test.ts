import { randomUUID } from 'node:crypto';
import { subscribe, unsubscribe } from 'node:diagnostics_channel';
import { appendFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import {
  bindSpecToWorkspace,
  bootstrapProjectHome,
  createSpecificationForTesting,
  installProjectDefinitions,
  openSpecFlowEngine,
  updateWorkspaceRegistry,
  type SpecFlowEngine,
} from '../../src/testing';
import {
  PinnedCheckoutsStaleError,
  admitPinnedCheckouts,
  pinBoundCheckouts,
} from '../../src/specs/admission-evidence';
import { runVerifiedMutation } from '../../src/project/request-verification-memo';
import { WORKSPACE_IDENTITY_RELATIVE_PATH } from '../../src/project/workspace/identity';
import { createGitTestProject, git } from '../support/git-project';

const roots: string[] = [];
const xdg = process.env.XDG_CONFIG_HOME;
afterEach(async () => {
  if (xdg === undefined) {
    delete process.env.XDG_CONFIG_HOME;
  } else {
    process.env.XDG_CONFIG_HOME = xdg;
  }

  for (const root of roots.splice(0).reverse()) {
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 250 });
  }
});

/** A project whose global Git configuration lives in its own temporary XDG directory. */
async function projectWithLinked(count: number) {
  const configHome = await mkdtemp(join(tmpdir(), 'specflow-xdg-'));
  roots.push(configHome);
  process.env.XDG_CONFIG_HOME = configHome;
  const root = await createGitTestProject(
    'specflow-pinned-admission-',
    'runtime: {}\ngit:\n  enabled: true\n',
  );
  roots.push(root);
  const engine = await bootstrapProjectHome(root);
  await installProjectDefinitions(engine);
  const linked: string[] = [];
  for (let index = 0; index < count; index++) {
    const spec = await createSpecificationForTesting(engine, {
      operationId: randomUUID(),
      title: `Linked ${String(index)}`,
      created: '2026-12-04',
      archetype: { id: 'feature', version: 1 },
      target: { kind: 'new-worktree', baseRef: 'HEAD' },
    });
    roots.push(dirname(spec.workspaceRoot));
    linked.push(spec.workspaceRoot);
  }

  return { engine, root, linked, configHome };
}

async function gitDuring<T>(work: () => Promise<T>): Promise<{ result: T; spawns: string[][] }> {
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

const admit = (
  engine: SpecFlowEngine,
  pinned: NonNullable<Awaited<ReturnType<typeof pinBoundCheckouts>>>,
) => runVerifiedMutation(() => admitPinnedCheckouts(engine, pinned));

describe('Create admission with checkouts pinned before the lock (real Git)', () => {
  it('confirms every pinned checkout with one Git process, whatever their count', async () => {
    const { engine } = await projectWithLinked(3);
    const pinned = (await pinBoundCheckouts(engine))!;
    expect(pinned.checkouts.size).toBe(3);

    const { spawns } = await gitDuring(() => admit(engine, pinned));

    expect(spawns).toEqual([['config', '--list', '--show-origin', '-z']]);
  }, 300_000);

  it('holds the reservation lock with the same Git processes for 1 and for 4 bound checkouts', async () => {
    const reservationSection = async (count: number) => {
      const { engine } = await projectWithLinked(count);
      const outcomes: string[] = [];
      const spawnedAt: number[] = [];
      const sections: { from: number; to: number }[] = [];
      const onGit = () => {
        spawnedAt.push(performance.now());
      };

      const onLock = (message: unknown) => {
        const to = performance.now();
        sections.push({ from: to - (message as { heldMs: number }).heldMs, to });
      };

      const onAdmission = (message: unknown) => {
        outcomes.push((message as { outcome: string }).outcome);
      };

      subscribe('nevo.specflow.engine.git-process', onGit);
      subscribe('nevo.specflow.engine.control-lock', onLock);
      subscribe('nevo.specflow.engine.create-admission', onAdmission);
      try {
        await createSpecificationForTesting(engine, {
          operationId: randomUUID(),
          title: 'Measured',
          created: '2026-12-04',
          archetype: { id: 'feature', version: 1 },
          target: { kind: 'new-worktree', baseRef: 'HEAD' },
        });
      } finally {
        unsubscribe('nevo.specflow.engine.git-process', onGit);
        unsubscribe('nevo.specflow.engine.control-lock', onLock);
        unsubscribe('nevo.specflow.engine.create-admission', onAdmission);
      }

      // The first lock section of a Create is its reservation (the admission scan).
      const reservation = sections[0]!;

      return {
        outcomes,
        underLock: spawnedAt.filter((at) => at >= reservation.from && at <= reservation.to).length,
      };
    };

    const one = await reservationSection(1);
    const four = await reservationSection(4);

    expect(one.outcomes).toEqual(['pinned']);
    expect(four.outcomes).toEqual(['pinned']);
    // Before: about 7 more Git processes under the lock for each bound checkout.
    expect(four.underLock).toBe(one.underLock);
  }, 600_000);

  it.each([
    [
      "a linked checkout's own ignore rules",
      async ({ linked }: { linked: string[] }) =>
        appendFile(join(linked[0]!, '.gitignore'), '\n!.nevo/\n'),
    ],
    [
      'a nested ignore file appearing on the identity marker path',
      async ({ linked }: { linked: string[] }) =>
        writeFile(join(linked[0]!, '.nevo', '.gitignore'), '!local/\n'),
    ],
    [
      "a linked checkout's identity marker",
      async ({ linked }: { linked: string[] }) => {
        const marker = join(linked[0]!, WORKSPACE_IDENTITY_RELATIVE_PATH);
        await writeFile(marker, (await readFile(marker, 'utf8')) + ' ');
      },
    ],
    [
      "a linked checkout's branch (HEAD, read by includeIf onbranch)",
      ({ linked }: { linked: string[] }) => {
        git(linked[0]!, 'switch', '-q', '-c', 'moved-' + randomUUID().slice(0, 8));
      },
    ],
    [
      'the repository configuration',
      ({ root }: { root: string }) => {
        git(root, 'config', 'core.excludesFile', 'ignored');
      },
    ],
    [
      'a global Git configuration file created after the proof',
      async ({ configHome }: { configHome: string }) => {
        await mkdir(join(configHome, 'git'), { recursive: true });
        await writeFile(join(configHome, 'git', 'config'), '[core]\n\tignorecase = false\n');
      },
    ],
    [
      'the global excludes file',
      async ({ configHome }: { configHome: string }) => {
        await mkdir(join(configHome, 'git'), { recursive: true });
        await writeFile(join(configHome, 'git', 'ignore'), '*.tmp\n');
      },
    ],
    [
      'the workspace registry',
      async ({ engine, linked }: { engine: SpecFlowEngine; linked: string[] }) => {
        const workspaceId = (await engine.readRegistry()).workspaces.find(
          (workspace) => workspace.root === linked[0],
        )!.workspaceId;
        await updateWorkspaceRegistry(engine.context, (registry) =>
          bindSpecToWorkspace(registry, randomUUID(), workspaceId),
        );
      },
    ],
    [
      "a linked checkout's index (its identity marker now tracked, so no longer ignored)",
      ({ linked }: { linked: string[] }) => {
        git(linked[0]!, 'add', '-f', '--', WORKSPACE_IDENTITY_RELATIVE_PATH);
      },
    ],
  ])(
    'refuses the pin when %s changed after the proof',
    async (_, change) => {
      const project = await projectWithLinked(1);
      const pinned = (await pinBoundCheckouts(project.engine))!;

      await change(project);

      await expect(admit(project.engine, pinned)).rejects.toBeInstanceOf(PinnedCheckoutsStaleError);
    },
    300_000,
  );

  // Configuration that can differ between checkouts: each checkout's own is listed and pinned, so a
  // change that reaches only the linked checkout is still caught.
  it.each([
    [
      'a file only a conditional include of the linked checkout names',
      async ({ root, linked }: { root: string; linked: string[] }) => {
        // The Project Home's listing names `conditional` (its includeIf key) but never reads it, so
        // the file `conditional` includes is known only from the linked checkout's own listing.
        const conditional = join(root, '..', `linked-only-${randomUUID()}.gitconfig`);
        const nested = join(root, '..', `nested-${randomUUID()}.gitconfig`);
        roots.push(conditional, nested);
        await writeFile(nested, '[core]\n\tfsyncMethod = fsync\n');
        await writeFile(conditional, `[include]\n\tpath = ${nested.replaceAll('\\', '/')}\n`);
        // True only in the linked checkout: its branch.
        const branch = git(linked[0]!, 'branch', '--show-current');
        git(root, 'config', `includeIf.onbranch:${branch}.path`, conditional);

        return () => appendFile(nested, '\tlogAllRefUpdates = false\n');
      },
    ],
    [
      "a file the linked checkout's own configuration includes",
      async ({ root, linked }: { root: string; linked: string[] }) => {
        const included = join(root, '..', `worktree-only-${randomUUID()}.gitconfig`);
        roots.push(included);
        await writeFile(included, '[core]\n\tfsyncMethod = fsync\n');
        git(root, 'config', 'extensions.worktreeConfig', 'true');
        git(linked[0]!, 'config', '--worktree', 'include.path', included);

        return () => appendFile(included, '\tlogAllRefUpdates = false\n');
      },
    ],
    [
      "a split index (the identity marker now tracked in the linked checkout's split index)",
      ({ root, linked }: { root: string; linked: string[] }) => {
        git(root, 'config', 'core.splitIndex', 'true');
        git(linked[0]!, 'update-index', '--split-index');

        return () => {
          git(linked[0]!, 'add', '-f', '--', WORKSPACE_IDENTITY_RELATIVE_PATH);

          return Promise.resolve();
        };
      },
    ],
    [
      'a relative global excludes file, which names a file of each checkout',
      ({ root, linked }: { root: string; linked: string[] }) => {
        git(root, 'config', 'core.excludesFile', '.checkout-ignore');

        return () => writeFile(join(linked[0]!, '.checkout-ignore'), '*.tmp\n');
      },
    ],
  ])(
    'refuses the pin when %s changed after the proof',
    async (_, prepare) => {
      const project = await projectWithLinked(1);
      const change = await prepare(project);
      const pinned = (await pinBoundCheckouts(project.engine))!;

      await change();

      await expect(admit(project.engine, pinned)).rejects.toBeInstanceOf(PinnedCheckoutsStaleError);
    },
    300_000,
  );

  it('pins nothing when a configuration path is one it does not resolve, and Create proves with Git', async () => {
    const { engine, root } = await projectWithLinked(1);
    // Git expands its installation prefix on all platforms, but admission cannot pin it.
    // A named user's home (e.g. ~nobody) can make Git for Windows fail before admission.
    git(root, 'config', 'core.excludesFile', `%(prefix)/specflow-test-${randomUUID()}.ignore`);
    const outcomes: string[] = [];
    const onAdmission = (message: unknown) => {
      outcomes.push((message as { outcome: string }).outcome);
    };

    await expect(pinBoundCheckouts(engine)).rejects.toBeInstanceOf(PinnedCheckoutsStaleError);
    subscribe('nevo.specflow.engine.create-admission', onAdmission);
    try {
      await createSpecificationForTesting(engine, {
        operationId: randomUUID(),
        title: 'Unpinned',
        created: '2026-12-05',
        archetype: { id: 'feature', version: 1 },
        target: { kind: 'new-worktree', baseRef: 'HEAD' },
      });
    } finally {
      unsubscribe('nevo.specflow.engine.create-admission', onAdmission);
    }

    expect(outcomes).toEqual(['git']);
  }, 300_000);

  it('does not pin the checkout the Engine was opened in: it was verified before its evidence', async () => {
    const { engine, linked } = await projectWithLinked(2);
    const fromLinked = await openSpecFlowEngine({ cwd: linked[0]! });

    const pinned = (await pinBoundCheckouts(fromLinked))!;

    const pinnedRoots = [...pinned.checkouts.values()].map((checkout) => checkout.root);
    expect(pinnedRoots).toEqual([linked[1]]);
    expect((await engine.readRegistry()).revision).toBe(pinned.registryRevision);
  }, 300_000);

  it('does not pin a checkout whose configuration changed between choosing and reading its evidence', async () => {
    const { engine, root, linked } = await projectWithLinked(1);
    // Per-worktree configuration: each checkout's own listing decides its evidence.
    git(root, 'config', 'extensions.worktreeConfig', 'true');
    const included = join(root, '..', `late-${randomUUID()}.gitconfig`);
    roots.push(included);
    await writeFile(included, '[core]\n\tfsyncMethod = fsync\n');

    const pinned = (await pinBoundCheckouts(engine, {
      afterEvidencePaths: () => {
        git(linked[0]!, 'config', '--worktree', 'include.path', included);

        return Promise.resolve();
      },
    }))!;

    // Unpinned: the admission verifies it with Git under the lock.
    expect(pinned.checkouts.size).toBe(0);
  }, 300_000);
});
