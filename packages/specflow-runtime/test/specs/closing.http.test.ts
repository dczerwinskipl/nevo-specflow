// A Close through a pull request over HTTP and in the background, with the Git host in memory.
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import type { CloseResult, SpecificationClosingRead } from '@nevo/specflow-contracts/specs';
import type {
  ArchivedSpecOverviewItem,
  SpecOverviewItem,
  SpecsOverview,
} from '@nevo/specflow-contracts/specs/overview';
import type { SpecificationWorkspaceResponse } from '@nevo/specflow-contracts/specs/workspace';
import {
  bootstrapProjectHome,
  createSpecificationForTesting,
  FakeHost,
} from '@nevo/specflow-engine/testing';
import { afterEach, expect, it, vi } from 'vitest';

import { authCookieNames } from '../../src/features/auth/authentication/http/cookies';
import { InMemoryAuthenticationStore } from '../../src/features/auth/authentication/store/in-memory-store';
import { createRuntimeApp } from '../../src/server/app';
import { passwordConfig } from '../auth/support/config';

const roots: string[] = [];
afterEach(async () => {
  for (const root of roots.splice(0).reverse()) {
    await rm(root, { recursive: true, force: true, maxRetries: 6, retryDelay: 250 });
  }
});

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', args, { cwd, encoding: 'utf8', stdio: 'pipe', windowsHide: true }).trim();

async function commit(root: string, path: string, content: string): Promise<void> {
  await writeFile(join(root, path), content);
  git(root, 'add', '--', path);
  git(root, 'commit', '-q', '-m', `change ${path}`);
}

/** A project with a remote and a Specification in a worktree, whose branch is merged at the host. */
async function mergedSpecification() {
  const directory = await realpath(await mkdtemp(join(tmpdir(), 'nevo-http-closing-')));
  roots.push(directory);
  const bare = join(directory, 'origin.git');
  git(directory, 'init', '-q', '--bare', '-b', 'main', bare);
  const clone = (name: string) => {
    const settings = ['core.autocrlf=false', 'user.name=Test', 'user.email=test@example.org'];
    git(directory, 'clone', '-q', ...settings.flatMap((each) => ['-c', each]), bare, name);

    return join(directory, name);
  };

  const root = clone('shop');
  git(root, 'checkout', '-q', '-B', 'main');
  await commit(root, '.gitignore', '.nevo/local/\n');
  await mkdir(join(root, '.nevo'));
  await commit(
    root,
    '.nevo/config.yaml',
    'runtime: {}\ngit:\n  enabled: true\n  integrationTargetBranch: main\n',
  );
  git(root, 'push', '-q', '-u', 'origin', 'main');
  const there = clone('host');
  const host = new FakeHost({
    headOf: (branch) => git(bare, 'rev-parse', branch),
    merge: ({ branch, base }) => {
      git(there, 'fetch', '-q', 'origin');
      git(there, 'checkout', '-q', '-B', base, `origin/${base}`);
      git(there, 'merge', '-q', '--no-ff', '-m', `Merge ${branch}`, `origin/${branch}`);
      git(there, 'push', '-q', 'origin', base);

      return git(there, 'rev-parse', 'HEAD');
    },
  });
  const engine = await bootstrapProjectHome(root);
  const spec = await createSpecificationForTesting(engine, {
    operationId: randomUUID(),
    title: 'Checkout',
    created: '2026-12-30',
    archetype: { id: 'minimal', version: 1 },
    target: { kind: 'new-worktree', baseRef: 'HEAD' },
  });
  const work = spec.workspaceRoot;
  roots.push(dirname(work));
  git(work, 'add', '-A');
  git(work, 'commit', '-q', '--allow-empty', '-m', 'specification');
  const branch = git(work, 'symbolic-ref', '--short', 'HEAD');
  git(work, 'push', '-q', 'origin', branch);
  host.mergeNow(host.open({ branch, base: 'main' }).number);
  // Nothing of it is left to merge.
  host.open({ branch, base: 'main' });

  return { engine, host, spec, work };
}

it('answers 202, tells everybody how it stands, and goes on after a restart while the person may', async () => {
  const { engine, host, spec, work } = await mergedSpecification();
  const { specId } = spec;
  const store = new InMemoryAuthenticationStore();
  /** A Runtime started anew, with these roles. */
  const runtime = async (owner: 'admin' | 'viewer') => {
    const config = passwordConfig();
    const app = await createRuntimeApp(
      {
        ...config,
        authentication: {
          ...config.authentication,
          users: { owner: { name: 'Owner' }, guest: { name: 'Guest' }, 'demo-user': { name: 'D' } },
        },
        authorization: {
          assignments: [
            { userId: 'owner', role: owner, scope: {} },
            { userId: 'guest', role: 'viewer', scope: {} },
          ],
        },
      },
      { auth: { store }, specs: { engine, closingHost: host.host } },
    );
    const as = (userId: string) => {
      const session = store.createSession({ userId, authenticatedWith: { kind: 'password' } });
      const headers = { cookie: `${authCookieNames(config.server.port).session}=${session}` };

      return async <T>(url: string, payload?: object) => {
        const answer = await app.inject({
          url,
          headers,
          ...(payload ? { method: 'POST' as const, payload } : {}),
        });

        return { status: answer.statusCode, body: answer.json<T>(), text: answer.body };
      };
    };

    return { app, owner: as('owner'), guest: as('guest') };
  };

  const closingUrl = `/api/specs/${specId}/closing`;
  type Ask = Awaited<ReturnType<typeof runtime>>['guest'];
  const rowOf = async (ask: Ask, collection: 'current' | 'archive') => {
    const { body } = await ask<SpecsOverview>(`/api/specs/overview?collection=${collection}`);

    return (body.items as SpecOverviewItem[]).find(({ id }) => id === specId);
  };

  host.opened = { ci: 'running', merge: { state: 'blocked', blockers: [] } };

  const first = await runtime('admin');
  const operationId = randomUUID();
  try {
    const closed = await first.owner<CloseResult>(`/api/specs/${specId}/close`, {
      operationId,
    });
    expect([closed.status, closed.body.status], closed.text).toEqual([202, 'in-progress']);
    expect(closed.body).toMatchObject({
      closing: {
        step: 'waiting',
        standing: { kind: 'ci-running' },
        changeRequest: { number: 82 },
      },
    });

    const operationUrl = `/api/specs/${specId}/close/operations/${operationId}`;
    const checked = await first.owner<CloseResult>(`${operationUrl}/resume`, {
      files: { worktree: 'keep' },
    });
    expect([checked.status, checked.body.filesNotUsed], checked.text).toEqual([202, true]);

    // SpecFlow closes the open one of the branch itself, so nobody merges it meanwhile.
    const merged = await first.owner<{ reason: string }>(
      `/api/specs/${specId}/change-requests/81/merge`,
      { headCommit: 'a'.repeat(40), base: 'main', via: 'merge', method: 'merge' },
    );
    expect([merged.status, merged.body.reason]).toEqual([409, 'closing']);

    const { status, body } = await first.guest<SpecificationClosingRead>(closingUrl);
    expect([status, body.closing?.step]).toEqual([200, 'waiting']);
    // The pull request is not a viewer's, as on the Repository screen.
    expect(body.closing).not.toHaveProperty('changeRequest');
    expect(await rowOf(first.guest, 'current')).toMatchObject({
      closing: body.closing,
      classification: { section: 'in-progress' },
    });
    const workspace = await first.guest<SpecificationWorkspaceResponse>(
      `/api/specs/${specId}/workspace`,
    );
    expect(workspace.body.closing).toEqual(body.closing);
    expect(workspace.body.checkout?.kind).toBe('linked');
    expect((await first.guest(`${operationUrl}/cancel`, {})).status).toBe(403);
  } finally {
    await first.app.close();
  }

  const archive = host.requestsMade[0]!.number;
  host.change(archive, { ci: 'passed', merge: { state: 'ready', blockers: [] } });

  // Whoever closed it may not any more.
  const second = await runtime('viewer');
  try {
    await second.app.listen({ port: 0, host: '127.0.0.1' });
    await vi.waitFor(
      async () => {
        const { body } = await second.guest<SpecificationClosingRead>(closingUrl);
        expect(body.closing?.standing?.kind).toBe('not-allowed');
      },
      { timeout: 60_000, interval: 250 },
    );
    expect(await rowOf(second.guest, 'current')).toMatchObject({
      classification: { section: 'requires-attention' },
    });
    expect(host.find(archive)?.state).toBe('open');
  } finally {
    await second.app.close();
  }

  const third = await runtime('admin');
  try {
    await third.app.listen({ port: 0, host: '127.0.0.1' });
    await vi.waitFor(
      async () => {
        const { body } = await third.guest<SpecificationClosingRead>(closingUrl);
        expect(body).toEqual({});
      },
      { timeout: 90_000, interval: 250 },
    );
    expect(host.find(archive)?.state).toBe('merged');
    expect(await rowOf(third.guest, 'current')).toBeUndefined();
    const row = (await rowOf(third.guest, 'archive')) as ArchivedSpecOverviewItem;
    const { archivedAt } = row;
    // The list tells the pull request to the same people as the page of the Specification.
    expect(row).not.toHaveProperty('pullRequests');
    expect((await rowOf(third.owner, 'archive'))?.pullRequests).toEqual([
      { number: archive, url: host.find(archive)?.url },
    ]);
    const workspaceOf = async (ask: Ask) =>
      (await ask<SpecificationWorkspaceResponse>(`/api/specs/${specId}/workspace`)).body;
    expect(await workspaceOf(third.owner)).toMatchObject({
      closedAt: archivedAt,
      archiveChangeRequest: { number: archive },
      branchChangeRequest: { number: 81, outcome: 'closed' },
    });
    expect(host.find(81)?.state).toBe('closed');
    const forViewer = await workspaceOf(third.guest);
    expect(forViewer.closedAt).toBe(archivedAt);
    expect(forViewer).not.toHaveProperty('archiveChangeRequest');
    expect(forViewer).not.toHaveProperty('branchChangeRequest');
    expect(existsSync(work)).toBe(false);
    // The archive is read from the main folder, which is not a checkout of its work.
    expect(forViewer).not.toHaveProperty('checkout');
    const again = await third.owner<CloseResult>(
      `/api/specs/${specId}/close/operations/${operationId}`,
    );
    expect(again.body).toMatchObject({
      status: 'completed',
      outcome: 'integrated-and-removed',
      branchChangeRequest: { number: 81, outcome: 'closed' },
    });
  } finally {
    await third.app.close();
  }
}, 180_000);
