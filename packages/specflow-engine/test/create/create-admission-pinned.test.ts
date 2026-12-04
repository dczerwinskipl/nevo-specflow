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
});
