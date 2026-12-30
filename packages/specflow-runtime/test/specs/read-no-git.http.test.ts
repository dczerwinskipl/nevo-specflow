import { subscribe, unsubscribe } from 'node:diagnostics_channel';
import { randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { openWorkflow, startSpecificationExecution } from '@nevo/specflow-engine';
import {
  bootstrapProjectHome,
  createSpecificationFromRequestForTesting as createSpecificationFromRequest,
} from '@nevo/specflow-engine/testing';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { createRuntimeApp } from '../../src/server/app';
import { passwordConfig } from '../auth/support/config';

const roots: string[] = [];
afterEach(async () => {
  await Promise.all(
    roots.splice(0).map((root) => rm(root, { recursive: true, force: true, maxRetries: 5 })),
  );
});

function git(cwd: string, ...args: string[]): void {
  execFileSync('git', args, { cwd, windowsHide: true });
}

/** A repository with one Specification in its only checkout. */
async function openProject(isGitEnabled: boolean) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'specflow-read-nogit-')));
  roots.push(root);
  git(root, 'init', '-q', '-b', 'main');
  await mkdir(join(root, '.nevo'));
  await writeFile(join(root, '.gitignore'), '.nevo/local/\n');
  await writeFile(
    join(root, '.nevo/config.yaml'),
    `runtime: {}\ngit:\n  enabled: ${String(isGitEnabled)}\n  integrationTargetBranch: main\n`,
  );
  git(root, 'add', '.gitignore', '.nevo/config.yaml');
  git(
    root,
    '-c',
    'user.name=SpecFlow Test',
    '-c',
    'user.email=specflow@example.invalid',
    'commit',
    '-qm',
    'initial',
  );
  const engine = await bootstrapProjectHome(root);
  const { specId } = await createSpecificationFromRequest(engine, {
    archetype: { id: 'minimal', version: 1 },
    operationId: randomUUID(),
    title: 'Guarded HTTP read',
    target: { kind: 'existing', workspaceId: engine.workspace.workspaceId },
  });

  return { engine, root, specId };
}

describe('read endpoints never spawn Git (HTTP regression guard)', () => {
  it.each([
    ['overview current', () => '/api/specs/overview?collection=current'],
    ['overview archive', () => '/api/specs/overview?collection=archive'],
    ['workspace', (specId: string) => `/api/specs/${specId}/workspace`],
    ['create-options', () => '/api/specs/create-options'],
    [
      'branch update stage',
      (specId: string) => `/api/specs/${specId}/branch-update/${randomUUID()}/stage`,
    ],
    [
      'stage of the creation of a pull request',
      (specId: string) => `/api/specs/${specId}/change-requests/new/${randomUUID()}/stage`,
    ],
    ['workflow findings', (specId: string) => `/api/specs/${specId}/workflow/findings`],
    ['workflow actions', (specId: string) => `/api/specs/${specId}/workflow/actions`],
  ])(
    '%s spawns zero Git processes with git.enabled false',
    async (name, url) => {
      const { engine, specId } = await openProject(false);
      if (name === 'workflow findings') {
        await startSpecificationExecution(await openWorkflow(engine), {
          specId,
          archetype: 'minimal',
          actor: { class: 'human', details: { actorId: 'owner', trust: 'local' } },
        });
      }

      const config = passwordConfig();
      const app = await createRuntimeApp(
        { ...config, authentication: { ...config.authentication, mode: 'none' as const } },
        { specs: { engine } },
      );
      const spawns: unknown[] = [];
      const listener = (message: unknown): void => void spawns.push(message);
      subscribe('nevo.specflow.engine.git-process', listener);
      try {
        const response = await app.inject(url(specId));
        expect(response.statusCode, response.body).toBe(200);
        expect(spawns).toEqual([]);
      } finally {
        unsubscribe('nevo.specflow.engine.git-process', listener);
        await app.close();
      }
    },
    240000,
  );
});

it('reads of a branch ask Git for facts only, and nothing twice', async () => {
  const { engine, specId } = await openProject(true);
  const config = passwordConfig();
  const app = await createRuntimeApp(
    { ...config, authentication: { ...config.authentication, mode: 'none' as const } },
    { specs: { engine } },
  );
  let commands: string[] = [];
  const listener = (message: unknown): void => {
    const { cwd, args } = message as { readonly cwd: string; readonly args: readonly string[] };
    commands.push([cwd, ...args].join(' '));
  };

  subscribe('nevo.specflow.engine.git-process', listener);
  try {
    for (const url of [
      'branch-update',
      'branch/commits?range=branch',
      'branch/remote',
      'change-requests',
      'git',
    ]) {
      commands = [];
      const response = await app.inject(`/api/specs/${specId}/${url}`);
      expect(response.statusCode, `${url}: ${response.body}`).toBe(200);
      expect(commands.length, url).toBeGreaterThan(0);
      // What an operation proves the checkout with.
      expect(commands.filter((command) => /worktree list|check-ignore/u.test(command))).toEqual([]);
      expect(commands.filter((command, at) => commands.indexOf(command) !== at)).toEqual([]);
    }
  } finally {
    unsubscribe('nevo.specflow.engine.git-process', listener);
    await app.close();
  }
}, 240_000);

it('a branch switched while the host is waited for is read with its own commits', async () => {
  const { engine, root, specId } = await openProject(true);
  const identity = ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid'];
  git(root, 'remote', 'add', 'origin', 'https://github.com/example/shop.git');
  const branches = { 'feature/one': 1, 'feature/three': 3 };
  for (const [branch, commits] of Object.entries(branches)) {
    git(root, 'checkout', '-q', '-b', branch, 'main');
    for (let number = 0; number < commits; number += 1) {
      git(root, ...identity, 'commit', '-q', '--allow-empty', '-m', branch);
    }
  }

  await writeFile(
    join(root, '.nevo/local/config.yaml'),
    'git:\n  hosting:\n    tokenEnv:\n      github.com: SPECFLOW_TEST_TOKEN\n',
  );
  vi.stubEnv('SPECFLOW_TEST_TOKEN', 'token');
  const send = vi.fn<typeof fetch>();
  vi.stubGlobal('fetch', send);
  const config = passwordConfig();
  const app = await createRuntimeApp(
    { ...config, authentication: { ...config.authentication, mode: 'none' as const } },
    { specs: { engine } },
  );
  try {
    for (const [branch, answer] of [
      ['feature/one', () => Promise.reject(new TypeError('fetch failed'))],
      // Then the read goes on without an answer.
      ['feature/three', () => new Promise<never>(() => undefined)],
    ] as const) {
      send.mockImplementationOnce(() => {
        git(root, 'checkout', '-q', branch);

        return answer();
      });
      const response = await app.inject(`/api/specs/${specId}/branch-update`);
      expect(response.json()).toMatchObject({
        preview: { branch, relation: { ahead: branches[branch] } },
      });
    }

    expect(send).toHaveBeenCalledTimes(2);
  } finally {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    await app.close();
  }
}, 240_000);
