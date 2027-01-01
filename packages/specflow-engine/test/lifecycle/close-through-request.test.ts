// A Close through a change request in real repositories, with the host in memory.
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import {
  advanceClosing,
  listClosings,
  pushBranch,
  readClosings,
  readClosingsOf,
  readNewChangeRequest,
  withCheckoutQuiescence,
  withClosing,
  type SpecFlowEngine,
} from '../../src';
import { withdrawClose } from '../../src/specs/lifecycle/close/checkpoint';
import { commitArchive } from '../../src/specs/lifecycle/closing/archive-tree';
import { FakeHost } from '../../src/specs/lifecycle/closing/host.test-support';
import {
  bootstrapProjectHome,
  closeSpecification,
  closeWorkspace,
  closeWorktree,
  createSpecificationForTesting,
  listCloseJournals,
  previewCloseOperation,
  readWorkspaceRegistry,
  reserveCloseOperation,
} from '../../src/testing';

const CONFIG = 'runtime: {}\ngit:\n  enabled: true\n  integrationTargetBranch: main\n';
const WITHOUT_API = { changeRequests: false, boundMerge: false, mergedHeads: false };
const created: string[] = [];
afterEach(async () => {
  for (const root of created.splice(0).reverse()) {
    await rm(root, { recursive: true, force: true, maxRetries: 6, retryDelay: 250 });
  }
});

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', args, { cwd, encoding: 'utf8', stdio: 'pipe', windowsHide: true }).trim();

const headOf = (root: string, revision = 'HEAD') => git(root, 'rev-parse', revision);

async function commit(root: string, path: string, content = `${path}\n`): Promise<string> {
  await writeFile(join(root, path), content);
  git(root, 'add', '--', path);
  git(root, 'commit', '-q', '-m', `change ${path}`);

  return headOf(root);
}

/** A project with a remote, a Specification in a worktree with one commit of code, and its host. */
async function project() {
  const directory = await realpath(await mkdtemp(join(tmpdir(), 'nevo-closing-')));
  created.push(directory);
  const bare = join(directory, 'origin.git');
  git(directory, 'init', '-q', '--bare', '-b', 'main', bare);
  const clone = (name: string) => {
    const root = join(directory, name);
    const settings = ['core.autocrlf=false', 'user.name=Test', 'user.email=test@example.org'];
    git(directory, 'clone', '-q', ...settings.flatMap((setting) => ['-c', setting]), bare, root);

    return root;
  };

  const root = clone('shop');
  git(root, 'checkout', '-q', '-B', 'main');
  await commit(root, '.gitignore', '.nevo/local/\nlocal.env\n');
  await mkdir(join(root, '.nevo'));
  await commit(root, '.nevo/config.yaml', CONFIG);
  git(root, 'push', '-q', '-u', 'origin', 'main');
  const bootstrapped = await bootstrapProjectHome(root);

  /** The host works on a clone of its own. */
  const there = clone('host');
  const host = new FakeHost({
    headOf: (branch) => headOf(bare, branch),
    merge: ({ branch, base, number }) => {
      git(there, 'fetch', '-q', 'origin');
      git(there, 'checkout', '-q', '-B', base, `origin/${base}`);
      git(there, 'merge', '-q', '--squash', `origin/${branch}`);
      git(there, 'commit', '-q', '-m', `${branch} (#${String(number)})`);
      git(there, 'push', '-q', 'origin', base);

      return headOf(there);
    },
  });
  const engine = withClosing(bootstrapped, host);
  const spec = await createSpecificationForTesting(engine, {
    operationId: randomUUID(),
    title: 'Checkout',
    created: '2026-12-30',
    archetype: { id: 'minimal', version: 1 },
    target: { kind: 'new-worktree', baseRef: 'HEAD' },
  });
  const work = spec.workspaceRoot;
  created.push(dirname(work));
  git(work, 'add', '-A');
  git(work, 'commit', '-q', '--allow-empty', '-m', 'specification');
  await commit(work, 'code.txt');
  const branch = git(work, 'symbolic-ref', '--short', 'HEAD');

  return {
    root,
    work,
    there,
    mergeByHand: (merged: string) => {
      git(there, 'fetch', '-q', 'origin');
      git(there, 'checkout', '-q', '-B', 'main', 'origin/main');
      git(there, 'merge', '-q', '--no-ff', '-m', `Merge ${merged}`, `origin/${merged}`);
      git(there, 'push', '-q', 'origin', 'main');
    },
    bare,
    host,
    engine,
    spec,
    branch,
    request: () => ({
      kind: 'specification-close' as const,
      operationId: randomUUID(),
      specId: spec.specId,
      startedBy: 'local:owner',
    }),
    /** The change request with the code of the Specification, merged by the host. */
    mergeCode: () => {
      git(work, 'push', '-q', 'origin', branch);
      host.mergeNow(host.open({ branch, base: 'main' }).number);
    },
  };
}

describe('the start of a Close through a change request', () => {
  it('needs everything of the branch in main of the remote, and holds nothing of the main folder', async () => {
    const { root, work, there, host, engine, spec, branch, request, mergeCode } = await project();
    const plan = await previewCloseOperation(engine, request());
    expect(plan).toMatchObject({ via: 'pull-request', targetBranch: 'main' });
    expect(plan.target).toBeUndefined();
    expect(plan.resources).toEqual(
      [
        `checkout:${plan.source.workspaceId}`,
        `ref:refs/heads/${branch.toLowerCase()}`,
        `spec:${spec.specId}`,
      ].sort(),
    );

    const reserve = () => reserveCloseOperation(engine, request());
    await expect(reserve()).rejects.toMatchObject({ notIntegrated: { reason: 'request-missing' } });
    host.silence = { ok: false, reason: 'signed-out' };
    await expect(reserve()).rejects.toMatchObject({ notIntegrated: { reason: 'signed-out' } });
    host.silence = undefined;
    expect(await listCloseJournals(engine.context)).toEqual([]);

    mergeCode();
    // Work since the merge is not in main.
    await commit(work, 'later.txt');
    await expect(reserve()).rejects.toMatchObject({
      notIntegrated: { reason: 'update-first' },
    });
    git(work, 'reset', '-q', '--hard', 'HEAD^');
    // Somebody goes on with the merged branch from elsewhere.
    git(there, 'fetch', '-q', 'origin');
    git(there, 'checkout', '-q', '-B', branch, `origin/${branch}`);
    await commit(there, 'elsewhere.txt');
    git(there, 'push', '-q', 'origin', branch);
    await expect(reserve()).rejects.toMatchObject({ notIntegrated: { reason: 'pull-first' } });
    git(there, 'push', '-q', '-f', 'origin', `${headOf(work)}:refs/heads/${branch}`);

    const before = [headOf(root), git(work, 'status', '--porcelain'), git(work, 'show-ref')];
    const { journal } = await reserve();
    expect([headOf(root), git(work, 'status', '--porcelain')]).toEqual(before.slice(0, 2));
    expect(journal).toMatchObject({
      stage: 'reserved',
      cleanup: {},
      request: {
        startedBy: 'local:owner',
        since: headOf(work, 'origin/main'),
        activeFiles: [
          { relativePath: `specs/active/${spec.slug}/overview.md` },
          { relativePath: `specs/active/${spec.slug}/specification.yaml` },
        ],
      },
    });
    expect(journal.request?.branch).toMatch(/^specflow\/archive-nevo-1-[0-9a-f]{8}$/u);

    // The archive gets into main after all: a closing started then has only to find it.
    const { archiveTree, startedAt, since } = journal.request!;
    const archived = await commitArchive(
      work,
      { slug: spec.slug, archiveTree },
      { operationId: journal.plan.operationId, startedAt, base: since },
    );
    git(work, 'push', '-q', 'origin', `${archived}:refs/heads/main`);
    await withdrawClose(engine, journal);
    const again = (await reserve()).journal.request!;
    expect(again.since).toBe(git(work, 'merge-base', 'HEAD', archived));
  });

  it('merges here when the project says so, and never in place of a change request that cannot be', async () => {
    const { root, engine, request } = await project();
    const setting = async (value: string) => {
      await commit(root, '.nevo/config.yaml', `${CONFIG}  integration: ${value}\n`);
      git(root, 'push', '-q', 'origin', 'main');
    };

    await setting('local');
    expect(await previewCloseOperation(engine, request())).toMatchObject({
      target: { branch: 'main' },
    });
    const worktree = { kind: 'worktree-close' as const, specId: request().specId };
    expect(await previewCloseOperation(engine, worktree)).toMatchObject({ kind: 'worktree-close' });

    await setting('pull-request');
    git(root, 'remote', 'remove', 'origin');
    await expect(previewCloseOperation(engine, request())).rejects.toMatchObject({
      message: 'The project has no remote SpecFlow can use.',
      notIntegrated: { reason: 'no-remote' },
    });
    expect(await previewCloseOperation(engine, worktree)).toMatchObject({ kind: 'worktree-close' });
  });
});

describe('a Close of the worktree where branches go through a change request', () => {
  it('merges nothing here, and removes the worktree once main has its content', async () => {
    const { root, work, engine, spec, mergeCode } = await project();
    const { workspaceId } = (await readWorkspaceRegistry(engine.context)).workspaces.find(
      ({ kind }) => kind === 'linked',
    )!;
    const close = () => closeWorkspace(engine, { operationId: randomUUID(), workspaceId });
    // It would only be in the way of a merge.
    await writeFile(join(root, 'notes.txt'), 'mine\n');
    const before = headOf(root);
    const worktree = () =>
      closeWorktree(engine, { operationId: randomUUID(), specId: spec.specId });
    for (const refused of [close, worktree]) {
      await expect(refused()).rejects.toMatchObject({
        repository: [{ kind: 'merged-through-request' }],
      });
    }

    expect([headOf(root), await listCloseJournals(engine.context)]).toEqual([before, []]);
    await rm(join(root, 'notes.txt'));

    // The definitions the first Specification installed.
    git(root, 'push', '-q', 'origin', 'main');
    mergeCode();
    git(root, 'pull', '-q', '--ff-only');
    const main = headOf(root);
    expect(await close()).toMatchObject({ status: 'completed' });
    expect(headOf(root)).toBe(main);
    expect(existsSync(work)).toBe(false);
  });

  it('needs an archived Specification of the worktree in main as it is there', async () => {
    const { root, work, there, engine, spec, request, mergeCode } = await project();
    const { workspaceId } = (await readWorkspaceRegistry(engine.context)).workspaces.find(
      ({ kind }) => kind === 'linked',
    )!;
    git(root, 'push', '-q', 'origin', 'main');
    await closeSpecification(engine, { ...request(), integrateToTargetBranch: false });
    mergeCode();
    git(work, 'fetch', '-q');
    git(work, 'merge', '-q', '--no-edit', 'origin/main');

    // The branch goes on with another Specification and does not touch the archived one.
    const second = await createSpecificationForTesting(engine, {
      operationId: randomUUID(),
      title: 'Payment',
      created: '2026-12-30',
      archetype: { id: 'minimal', version: 1 },
      target: { kind: 'existing', workspaceId },
    });
    git(work, 'add', '-A');
    git(work, 'commit', '-q', '--allow-empty', '-m', 'second specification');
    mergeCode();
    const archived = `specs/archive/${spec.slug}/overview.md`;
    await commit(there, archived, 'changed in main\n');
    git(there, 'push', '-q', 'origin', 'main');
    git(root, 'pull', '-q', '--ff-only');

    const close = () => closeWorkspace(engine, { operationId: randomUUID(), workspaceId });
    const inWorktree = async () =>
      (await readWorkspaceRegistry(engine.context)).specBindings
        .filter((binding) => binding.workspaceId === workspaceId)
        .map(({ specId }) => specId)
        .sort();
    const journals = await listCloseJournals(engine.context);
    await expect(close()).rejects.toMatchObject({
      code: 'CLOSE_EXTERNAL_MERGE_MISMATCH',
      paths: [`specs/archive/${spec.slug}`],
    });
    expect(await listCloseJournals(engine.context)).toEqual(journals);
    expect(await inWorktree()).toEqual([spec.specId, second.specId].sort());
    expect(existsSync(work)).toBe(true);

    git(there, 'revert', '--no-edit', 'HEAD');
    git(there, 'push', '-q', 'origin', 'main');
    git(root, 'pull', '-q', '--ff-only');
    expect(await close()).toMatchObject({ status: 'completed' });
    expect(await inWorktree()).toEqual([]);
  });
});

describe('a whole Close through a change request', () => {
  const stateOf = async ({ context }: SpecFlowEngine, specId: string) => {
    const { primaryWorkspaceId, specBindings, workspaces } = await readWorkspaceRegistry(context);

    return {
      isInMainFolder:
        specBindings.find((binding) => binding.specId === specId)?.workspaceId ===
        primaryWorkspaceId,
      worktrees: workspaces.length - 1,
    };
  };

  it('archives, merges with a squash, levels main and removes the worktree in one call', async () => {
    const { root, work, bare, host, engine, spec, branch, request, mergeCode } = await project();
    // Written by an agent run and never committed: it goes into the archive as it is.
    const state = `specs/active/${spec.slug}/.execution/notes.yaml`;
    await mkdir(dirname(join(work, state)), { recursive: true });
    await writeFile(join(work, state), 'run: 1\n');
    mergeCode();
    // Nothing is left to merge of these: only the one into main is the closing's to close.
    const { number, url, headCommit } = host.open({ branch, base: 'main' });
    host.open({ branch, base: 'release' });

    const result = await closeSpecification(engine, request());
    expect(result).toMatchObject({
      status: 'completed',
      journal: { stage: 'completed', outcome: 'integrated-and-removed' },
    });
    expect(host.requestsMade.map(({ number: made, state: is }) => [made, is])).toEqual([
      [83, 'merged'],
      [82, 'open'],
      [81, 'closed'],
      [80, 'merged'],
    ]);
    expect(result.journal.request?.branchRequest).toEqual({
      number,
      url,
      headCommit,
      outcome: 'closed',
    });
    expect(await readClosingsOf(engine, spec.specId)).toMatchObject({
      closed: { branchRequest: { number, url, outcome: 'closed' } },
    });

    const archived = result.journal.request!;
    expect(headOf(root)).toBe(headOf(bare, 'main'));
    expect(headOf(root)).toBe(archived.merged!.commit);
    expect(git(root, 'status', '--porcelain')).toBe('');
    expect(git(root, 'diff', '--name-only', 'HEAD^', 'HEAD', '--', '.', ':!specs')).toBe('');
    expect(headOf(root, `HEAD:specs/archive/${spec.slug}`)).toBe(archived.archiveTree);
    expect(git(root, 'show', `HEAD:${state.replace('active', 'archive')}`)).toBe('run: 1');
    expect(git(root, 'ls-tree', 'HEAD', `specs/active/${spec.slug}`)).toBe('');
    expect(await stateOf(engine, spec.specId)).toEqual({ isInMainFolder: true, worktrees: 0 });
    expect(existsSync(work)).toBe(false);
    expect(git(root, 'for-each-ref', 'refs/nevo/closing')).toBe('');
    // The branches stay, here and there.
    expect(headOf(root, branch)).toBe(headOf(bare, branch));
    expect(headOf(bare, archived.branch)).toBe(archived.pushed);
  });

  it('waits at a host without an API, for the main folder, and for work in the worktree', async () => {
    const { root, work, there, host, engine, spec, branch, request, mergeByHand } = await project();
    host.capabilities = WITHOUT_API;
    git(work, 'push', '-q', 'origin', branch);
    mergeByHand(branch);

    // An agent starts after the admission asked, and nothing of the Close stays.
    let asked = 0;
    const busy = withCheckoutQuiescence(engine, () =>
      Promise.resolve(
        (asked += 1) === 1
          ? { quiet: true }
          : { quiet: false, message: 'An agent works here.', sessionIds: [] },
      ),
    );
    await expect(closeSpecification(busy, request())).rejects.toMatchObject({
      code: 'CLOSE_BLOCKED',
    });
    expect(asked).toBe(2);
    expect(await listCloseJournals(engine.context)).toEqual([]);

    const { journal } = await closeSpecification(engine, request());
    expect(journal).toMatchObject({
      stage: 'request-waiting',
      request: { standing: { kind: 'merge-by-hand' } },
    });
    expect(existsSync(join(work, 'specs', 'active', spec.slug))).toBe(true);
    const look = () => advanceClosing(engine, journal.plan.operationId);
    const shown = async () => (await listClosings(engine))[0];
    expect(await shown()).toMatchObject({ step: 'waiting', specId: spec.specId });
    expect(await shown()).not.toHaveProperty('closedAt');

    // A process that died while it wrote a journal blocks nothing; a journal nobody can read does.
    const journals = join(engine.context.project.stateRoot, 'engine', 'operations', 'close');
    await writeFile(join(journals, `.${randomUUID()}.json.${randomUUID()}.tmp`), '{');
    expect(await shown()).toMatchObject({ step: 'waiting' });
    expect(await look()).toMatchObject({ journal: { stage: 'request-waiting' } });
    const broken = join(journals, `${randomUUID()}.json`);
    await writeFile(broken, '{');
    await expect(shown()).rejects.toMatchObject({ code: 'CLOSE_JOURNAL_CORRUPT' });
    await rm(broken);

    mergeByHand(journal.request!.branch);
    await writeFile(join(root, 'notes.txt'), 'mine\n');
    const before = headOf(root);
    expect(await look()).toMatchObject({
      status: 'in-progress',
      journal: {
        stage: 'merge-confirmed',
        request: { standing: { kind: 'main-not-level', reason: 'dirty', paths: ['notes.txt'] } },
      },
    });
    expect(headOf(root)).toBe(before);
    // Its worktree is still there, and nothing more is sent or proposed from it.
    await expect(
      pushBranch(engine, { specId: spec.specId, branch, head: headOf(work) }),
    ).rejects.toMatchObject({ code: 'PUSH_BLOCKED' });
    expect(await readNewChangeRequest(engine, spec.specId, [])).toBe('nothing-new');
    expect(await readClosingsOf(engine, spec.specId)).toMatchObject({ closed: { branch } });
    expect(await shown()).toMatchObject({
      step: 'local-branch',
      closedAt: expect.any(String) as string,
    });

    await rm(join(root, 'notes.txt'));
    // A host lets go of the worktree first.
    await advanceClosing(engine, journal.plan.operationId, { beforeRemoval: true });
    expect(await shown()).toMatchObject({ step: 'worktree', removal: {} });
    expect(existsSync(work)).toBe(true);
    await writeFile(join(work, 'code.txt'), 'not committed\n');
    expect(await look()).toMatchObject({
      status: 'cleanup-pending',
      cleanup: { reason: 'worktree-changed' },
    });
    expect(headOf(root)).toBe(headOf(there));
    expect(await stateOf(engine, spec.specId)).toEqual({ isInMainFolder: true, worktrees: 1 });
    expect(await readFile(join(work, 'code.txt'), 'utf8')).toBe('not committed\n');

    git(work, 'checkout', '-q', '--', 'code.txt');
    expect(await look()).toMatchObject({ status: 'completed' });
    expect(await shown()).toBeUndefined();
    // Where and when it was closed stays.
    expect((await readClosings(engine)).closed).toEqual([
      {
        specId: spec.specId,
        closedAt: expect.any(String) as string,
        branch,
        integration: 'main',
      },
    ]);
    expect(existsSync(work)).toBe(false);
    expect(host.calls).toEqual([]);
  });

  it('completes once the archive is merged, also when somebody deleted the worktree', async () => {
    const { root, work, host, engine, spec, branch, request, mergeByHand } = await project();
    host.capabilities = WITHOUT_API;
    git(work, 'push', '-q', 'origin', branch);
    mergeByHand(branch);
    const { journal } = await closeSpecification(engine, request());
    mergeByHand(journal.request!.branch);
    await writeFile(join(root, 'notes.txt'), 'mine\n');
    await rm(work, { recursive: true, maxRetries: 6, retryDelay: 250 });

    const look = () => advanceClosing(engine, journal.plan.operationId);
    expect(await look()).toMatchObject({
      journal: {
        stage: 'merge-confirmed',
        request: { standing: { kind: 'main-not-level', reason: 'dirty' } },
      },
    });
    await rm(join(root, 'notes.txt'));
    expect(await look()).toMatchObject({ status: 'completed' });
    expect(await stateOf(engine, spec.specId)).toEqual({ isInMainFolder: true, worktrees: 0 });
    expect(git(root, 'for-each-ref', 'refs/nevo/closing')).toBe('');
    expect(git(root, 'worktree', 'list', '--porcelain')).not.toContain(branch);
  });
});
