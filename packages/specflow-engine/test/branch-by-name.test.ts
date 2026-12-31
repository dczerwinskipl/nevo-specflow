// The reads of a branch by its name, in a real repository: whoever made it and wherever it is.
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { cp, mkdir, mkdtemp, readdir, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { SpecFlowEngine } from '../src/application';
import { runBranchRead } from '../src/specs/branch-read';
import { readBranchRemoteState } from '../src/specs/branch-remote';
import {
  readBranchCommits,
  readBranchPreview,
  readCheckoutSpecifications,
} from '../src/specs/branch-update';
import { readBranchComparison, readConflictPatches } from '../src/specs/branch-update/comparison';
import { readChangeRequestBranch, readCommitsBehind } from '../src/specs/change-requests';
import { readProjectRepository } from '../src/specs/project-repository';
import {
  bootstrapProjectHome,
  createSpecificationForTesting,
  openSpecFlowEngine,
} from '../src/testing';
import {
  readBranchWorktree,
  readCommitChanges,
  readCommitPatches,
  readCommittedFile,
  readProposedRanges,
  readRangeChanges,
  readWorktreeChanges,
  readWorktreePatches,
  type HiddenCommitPaths,
} from '../src/workflow/checkout-git';

let sandbox: string;
let work: string;
let engine: SpecFlowEngine;

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', args, { cwd, encoding: 'utf8', stdio: 'pipe' }).trim();

const plumb = (args: string[], input = '', env: Record<string, string> = {}) =>
  execFileSync('git', args, {
    cwd: work,
    encoding: 'utf8',
    input,
    env: { ...process.env, ...env },
  }).trim();

/** A commit with `files` on top of `from`, on no branch and in no folder. */
function commit(from: string, subject: string, files: Readonly<Record<string, string>>): string {
  const env = { GIT_INDEX_FILE: join(sandbox, 'index') };
  plumb(['read-tree', from], '', env);
  for (const [path, content] of Object.entries(files)) {
    const blob = plumb(['hash-object', '-w', '--stdin'], content);
    plumb(['update-index', '--add', '--cacheinfo', `100644,${blob},${path}`], '', env);
  }

  return git(work, 'commit-tree', plumb(['write-tree'], '', env), '-p', from, '-m', subject);
}

/** A worktree somebody made with Git: SpecFlow does not know it. */
function byHand(branch: string, name: string): string {
  const folder = join(sandbox, name);
  git(work, 'worktree', 'add', '-q', folder, branch);

  return folder;
}

/** The rules of the Runtime in small: a `.nevoignore` of whole paths. */
const hidden: HiddenCommitPaths = async (root, commit) => {
  const file = join(root, '.nevoignore');
  const text =
    commit !== undefined
      ? await readCommittedFile(root, commit, '.nevoignore', 1024)
      : existsSync(file)
        ? await readFile(file, 'utf8')
        : undefined;
  const rules = (text ?? '').split('\n').filter(Boolean);

  return (path) => rules.includes(path);
};

const without = async (read: Promise<unknown>) => {
  const answer = JSON.stringify(await read);
  for (const path of [sandbox, sandbox.replaceAll('\\', '/'), sandbox.replaceAll('\\', '\\\\')]) {
    expect(answer).not.toContain(path);
  }
};

beforeAll(async () => {
  sandbox = await realpath(await mkdtemp(join(tmpdir(), 'nevo-branch-by-name-')));
  const remote = join(sandbox, 'origin.git');
  work = join(sandbox, 'work');
  git(sandbox, 'init', '-q', '--bare', '-b', 'main', remote);
  git(sandbox, 'init', '-q', '-b', 'main', work);
  for (const [name, value] of [
    ['core.autocrlf', 'false'],
    ['user.name', 'Test'],
    ['user.email', 'test@example.org'],
    ['maintenance.auto', 'false'],
    ['advice.detachedHead', 'false'],
  ] as const) {
    git(work, 'config', name, value);
  }

  await mkdir(join(work, '.nevo'));
  await writeFile(join(work, '.gitignore'), '.nevo/local/\n');
  await writeFile(join(work, '.nevoignore'), 'of-main.txt\n');
  await writeFile(join(work, 'shared.txt'), 'first\n');
  await writeFile(
    join(work, '.nevo/config.yaml'),
    'runtime: {}\ngit:\n  enabled: true\n  integrationTargetBranch: main\n',
  );
  git(work, 'add', '.');
  git(work, 'commit', '-q', '-m', 'initial');
  git(work, 'remote', 'add', 'origin', remote);
  engine = await bootstrapProjectHome(work);

  // Both sides change the same line, so an update stops there.
  const one = commit('main', 'one', { 'one.txt': 'one\n', 'shared.txt': 'branch\n' });
  git(work, 'branch', 'feature/nowhere', commit(one, 'two', { 'of-main.txt': 'x\n' }));
  git(work, 'branch', 'elsewhere', commit('main', 'elsewhere', { 'elsewhere.txt': 'x\n' }));
  git(work, 'reset', '-q', '--hard', commit('main', 'theirs', { 'shared.txt': 'main\n' }));
  git(work, 'push', '-q', 'origin', 'main');
  git(work, 'fetch', '-q', 'origin');
}, 60_000);

afterAll(() => rm(sandbox, { recursive: true, force: true, maxRetries: 6, retryDelay: 100 }));

const nowhere = { branch: 'feature/nowhere' };

describe('a branch that is checked out nowhere', () => {
  it('is read from its own commits while the main folder is on another branch', async () => {
    const head = git(work, 'rev-parse', nowhere.branch);
    const main = git(work, 'rev-parse', 'main');
    const remote = await readBranchRemoteState(engine, nowhere, { commits: true });
    expect(remote).toMatchObject({
      remote: { name: 'origin' },
      integration: { branch: 'main', local: { ahead: 0, behind: 0 } },
      branch: { name: nowhere.branch, head, state: 'unpublished', outgoing: { code: 2 } },
      blockers: [],
    });
    expect(remote).not.toHaveProperty('closesLocally');

    const page = await readBranchCommits(engine, { ...nowhere, range: 'branch' });
    expect(page).toMatchObject({ head, total: 2, integration: { remote: 'origin', commit: main } });
    expect(page.commits.map(({ subject }) => subject)).toEqual(['two', 'one']);
    const incoming = await readBranchCommits(engine, { ...nowhere, range: 'incoming' });
    expect(incoming.commits.map(({ subject }) => subject)).toEqual(['theirs']);
    const outgoing = await readBranchCommits(engine, { ...nowhere, range: 'outgoing' });
    expect(outgoing.total).toBe(2);

    expect(await readChangeRequestBranch(engine, nowhere)).toMatchObject({
      branch: nowhere.branch,
      integration: 'main',
    });
    expect(await readCommitsBehind(engine, nowhere)).toBe(1);
  });

  it('is compared with the integration branch, with the conflicts of an update', async () => {
    const compared = await readBranchComparison(engine, nowhere, []);
    expect(compared).toMatchObject({
      head: git(work, 'rev-parse', nowhere.branch),
      commits: { total: 2 },
      conflicts: { state: 'exact', paths: ['shared.txt'] },
      integration: { state: 'changes', paths: ['of-main.txt', 'one.txt', 'shared.txt'] },
    });
    const { files } = await readConflictPatches(
      engine,
      nowhere,
      [],
      { head: compared.head, tip: compared.tip, paths: ['shared.txt', 'of-main.txt'] },
      hidden,
    );
    expect(files).toMatchObject([{ state: 'patch' }, { state: 'missing' }]);

    const preview = await readBranchPreview(engine, nowhere);
    expect(preview).toMatchObject({
      branch: nowhere.branch,
      head: compared.head,
      integration: { branch: 'main', source: 'configured', commit: compared.tip },
      relation: { ahead: 2, behind: 1, bothSides: { count: 1, paths: ['shared.txt'] } },
      blockers: [],
    });
    expect(JSON.stringify(preview)).not.toMatch(/specification/iu);
  });

  it('opens its commits, those of its remote and of the integration branch, and no others', async () => {
    const [head, one] = git(work, 'rev-list', '--max-count=2', nowhere.branch).split('\n');
    const base = git(work, 'merge-base', nowhere.branch, 'main');
    const open = (sha: string) =>
      readCommitChanges(engine, undefined, nowhere, sha, hidden, 'branch');
    expect((await open(one!)).files).toMatchObject([
      { path: 'one.txt', kind: 'code' },
      { path: 'shared.txt' },
    ]);
    expect((await open(head!)).files).toMatchObject([{ path: 'of-main.txt', hidden: true }]);
    await expect(open(git(work, 'rev-parse', 'origin/main'))).resolves.toBeDefined();

    const theirs = commit(nowhere.branch, 'pushed by others', { 'theirs.txt': 'x\n' });
    git(work, 'push', '-q', 'origin', `${theirs}:refs/heads/${nowhere.branch}`);
    git(work, 'fetch', '-q', 'origin');
    await expect(open(theirs)).resolves.toBeDefined();
    expect(await readBranchRemoteState(engine, nowhere, { commits: true })).toMatchObject({
      branch: { state: 'to-pull', incoming: { total: 1, commits: [{ sha: theirs }] } },
    });
    expect(await readBranchPreview(engine, nowhere, 'upstream')).toMatchObject({
      integration: { branch: nowhere.branch, source: 'upstream', commit: theirs },
      relation: { ahead: 0, behind: 1 },
    });

    const refused = { code: 'COMMIT_NOT_FOUND' };
    const elsewhere = git(work, 'rev-parse', 'elsewhere');
    git(work, 'tag', 'only-a-tag', commit('main', 'tagged', { 'tagged.txt': 'x\n' }));
    await expect(open(elsewhere)).rejects.toMatchObject(refused);
    await expect(open(git(work, 'rev-parse', 'only-a-tag'))).rejects.toMatchObject(refused);
    await expect(open('0'.repeat(40))).rejects.toMatchObject(refused);
    // Without `repository.view` a branch by its name opens nothing.
    await expect(
      readCommitChanges(engine, undefined, nowhere, head!, hidden, 'attempts'),
    ).rejects.toMatchObject(refused);

    const range = await readRangeChanges(engine, nowhere, base, head!, hidden, 'branch');
    expect(range.files.map(({ path }) => path)).toEqual(['of-main.txt', 'one.txt', 'shared.txt']);
    await expect(
      readRangeChanges(engine, nowhere, base, elsewhere, hidden, 'branch'),
    ).rejects.toMatchObject(refused);
    expect(
      await readProposedRanges(engine, nowhere, [
        { base: git(work, 'rev-parse', 'main'), head: head! },
        { base, head: elsewhere },
      ]),
    ).toEqual([{ base, head }, undefined]);
  });

  it('is hidden by the rules in its last commit', async () => {
    const first = commit('main', 'both', { 'ours.txt': 'x\n', 'plain.txt': 'x\n' });
    const head = commit(first, 'hide it', { '.nevoignore': 'ours.txt\n', 'shared.txt': 'b\n' });
    git(work, 'branch', 'with-rules', head);
    const ref = { branch: 'with-rules' };
    const { files } = await readCommitChanges(engine, undefined, ref, first, hidden, 'branch');
    expect(files).toMatchObject([{ path: 'ours.txt', hidden: true }, { path: 'plain.txt' }]);
    expect(files[1]).not.toHaveProperty('hidden');

    // A larger one is none, as in a folder; a failed read refuses the answer.
    await expect(readCommittedFile(work, head, '.nevoignore', 8)).resolves.toBeUndefined();
    await expect(readCommittedFile(work, first, 'none', 1024)).resolves.toBeUndefined();
    await expect(readCommittedFile(work, '0'.repeat(40), 'none', 1024)).rejects.toThrow();
    const missing = `100644 blob ${'1'.repeat(40)}\t.nevoignore\n`;
    const damaged = git(
      work,
      'commit-tree',
      plumb(['mktree', '--missing'], missing),
      '-m',
      'damaged',
    );
    await expect(readCommittedFile(work, damaged, '.nevoignore', 1024)).rejects.toThrow();
  });

  it('has no uncommitted files', async () => {
    expect(await readBranchWorktree(engine, nowhere)).toEqual({ state: 'none' });
    expect(await readCheckoutSpecifications(engine, nowhere)).toEqual([]);
    await expect(readWorktreeChanges(engine, nowhere, hidden)).rejects.toMatchObject({
      code: 'SPEC_SOURCE_UNAVAILABLE',
      details: { cause: 'checkout-unavailable' },
    });
  });
});

describe('a branch in a worktree SpecFlow does not know', () => {
  it('shows its files by the rules of both folders, and never where they are', async () => {
    const ref = { branch: 'by-hand' };
    const secret = commit('main', 'secret', { 'own-secret.txt': 'x\n', 'seen.txt': 'x\n' });
    git(work, 'branch', ref.branch, secret);
    const folder = byHand(ref.branch, 'made-by-hand');
    // Its own rules are not the ones of the main folder, whose rules it does not repeat.
    await writeFile(join(folder, '.nevoignore'), 'own-secret.txt\n');
    await writeFile(join(folder, 'of-main.txt'), 'hidden by the main folder\n');
    await writeFile(join(folder, 'own-secret.txt'), 'changed\n');
    await writeFile(join(folder, 'seen.txt'), 'changed\n');

    expect(await readBranchWorktree(engine, ref)).toEqual({
      state: 'present',
      worktree: { name: 'made-by-hand', kind: 'linked', managed: false },
      head: secret,
      uncommittedFiles: 4,
    });
    const changes = await readWorktreeChanges(engine, ref, hidden);
    expect(changes.files.map(({ path, hidden: isHidden }) => [path, isHidden ?? false])).toEqual([
      ['.nevoignore', false],
      ['of-main.txt', true],
      ['own-secret.txt', true],
      ['seen.txt', false],
    ]);
    const seen = changes.files.at(-1)!;
    const patches = await readWorktreePatches(
      engine,
      ref,
      {
        readKey: changes.readKey,
        files: [
          { path: 'seen.txt', ...(seen.content !== undefined ? { content: seen.content } : {}) },
          { path: 'of-main.txt' },
          { path: 'own-secret.txt' },
        ],
      },
      hidden,
    );
    expect(patches.files.map(({ state }) => state)).toEqual(['patch', 'missing', 'missing']);
    // The same rules hold for what is committed.
    const committed = await readCommitChanges(engine, undefined, ref, secret, hidden, 'branch');
    expect(committed.files).toMatchObject([
      { path: 'own-secret.txt', hidden: true },
      { path: 'seen.txt' },
    ]);
    const { files } = await readCommitPatches(
      engine,
      undefined,
      ref,
      secret,
      { readKey: committed.readKey, files: [{ path: 'own-secret.txt' }] },
      hidden,
      'branch',
    );
    expect(files).toMatchObject([{ state: 'missing' }]);
    expect(await readCheckoutSpecifications(engine, ref)).toEqual([]);

    const preview = await readBranchPreview(engine, ref);
    expect(preview.blockers).toMatchObject([{ kind: 'uncommitted-changes', count: 4 }]);
    // How many, and never which.
    expect(JSON.stringify(preview.blockers)).not.toContain('seen.txt');
    await without(readBranchPreview(engine, ref));
    await without(readBranchWorktree(engine, ref));
    await without(readWorktreeChanges(engine, ref, hidden));
    await without(readBranchRemoteState(engine, ref, { commits: true }));
  });

  it('is read as it was while it is rebased', async () => {
    const ref = { branch: 'rebased' };
    const first = commit('main', 'mine', { 'rebased.txt': 'mine\n' });
    git(work, 'branch', ref.branch, first);
    const onto = commit('main', 'onto', { 'rebased.txt': 'onto\n' });
    const folder = byHand(ref.branch, 'rebased-by-hand');
    expect(() => git(folder, 'rebase', onto)).toThrow();
    expect(git(folder, 'rev-parse', 'HEAD')).not.toBe(first);

    expect(await readBranchRemoteState(engine, ref, { commits: false })).toMatchObject({
      branch: { name: ref.branch, head: first },
    });
    expect((await readBranchComparison(engine, ref, [])).head).toBe(first);
    expect(await readBranchWorktree(engine, ref)).toMatchObject({
      state: 'present',
      worktree: { rebasing: true },
    });
    const { head, blockers } = await readBranchPreview(engine, ref);
    expect(head).toBe(first);
    expect(blockers.map(({ kind }) => kind)).toEqual([
      'git-operation-in-progress',
      'uncommitted-changes',
    ]);
  });

  it('says which commit it is on, also when a new one leaves the number of files the same', async () => {
    const ref = { branch: 'committed-there' };
    git(work, 'branch', ref.branch, 'main');
    const folder = byHand(ref.branch, ref.branch);
    const read = async () => {
      const found = await readBranchWorktree(engine, ref);

      return found.state === 'present' ? [found.head, found.uncommittedFiles] : [];
    };

    expect(await read()).toEqual([git(work, 'rev-parse', 'main'), 0]);
    await writeFile(join(folder, 'there.txt'), 'mine\n');
    git(folder, 'add', '.');
    git(folder, 'commit', '-q', '-m', 'there');
    expect(await read()).toEqual([git(folder, 'rev-parse', 'HEAD'), 0]);

    // HEAD is not the branch until the rebase is over.
    const onto = commit('main', 'onto', { 'there.txt': 'theirs\n' });
    expect(() => git(folder, 'rebase', onto)).toThrow();
    const rebased = await readBranchWorktree(engine, ref);
    expect(rebased).toMatchObject({ state: 'present', worktree: { rebasing: true } });
    expect(rebased).not.toHaveProperty('head');
    git(folder, 'rebase', '--abort');
  });

  it.each(['gone', 'gone-and-locked'])('says that its folder is %s', async (name) => {
    git(work, 'branch', name, 'main');
    const folder = byHand(name, name);
    if (name.endsWith('locked')) {
      git(work, 'worktree', 'lock', folder);
    }

    await rm(folder, { recursive: true });
    const ref = { branch: name };
    expect(await readBranchWorktree(engine, ref)).toEqual({
      state: 'missing',
      worktree: { name, kind: 'linked', managed: false, missing: true },
    });
    await expect(readWorktreeChanges(engine, ref, hidden)).rejects.toMatchObject({
      code: 'SPEC_SOURCE_UNAVAILABLE',
      details: { cause: 'checkout-unavailable' },
    });
    // Its commits are in the repository all the same.
    expect((await readBranchPreview(engine, ref)).relation).toMatchObject({ ahead: 0 });
    await expect(readBranchComparison(engine, ref, [])).resolves.toBeDefined();
  });
});

it('finds the worktree of a branch under another spelling of its name', async () => {
  const before = git(work, 'config', '--default', 'false', 'core.ignorecase');
  git(work, 'branch', 'spelled', 'main');
  const folder = byHand('spelled', 'spelled');
  // As `git checkout SPELLED` leaves it where the file system ignores case.
  git(folder, 'symbolic-ref', 'HEAD', 'refs/heads/SPELLED');
  const read = async () => {
    const { branches } = await readProjectRepository(engine);

    return [
      (await readBranchWorktree(engine, { branch: 'spelled' })).state,
      branches.entries.find(({ name }) => name === 'spelled')?.worktree?.name,
    ];
  };

  try {
    git(work, 'config', 'core.ignorecase', 'true');
    expect(await read()).toEqual(['present', 'spelled']);
    git(work, 'config', 'core.ignorecase', 'false');
    expect(await read()).toEqual(['none', undefined]);
  } finally {
    git(work, 'config', 'core.ignorecase', before);
    git(work, 'worktree', 'remove', '--force', folder);
  }
});

describe('a name from outside', () => {
  it('is only ever a local branch', async () => {
    git(work, 'tag', 'v1', 'main');
    git(work, 'symbolic-ref', 'refs/heads/alias', 'refs/heads/main');
    // SpecFlow writes to no branch of this name, and reads it.
    git(work, 'branch', 'zażółć', 'main');
    await expect(readBranchPreview(engine, { branch: 'zażółć' })).resolves.toBeDefined();
    // One that begins as an option does is a branch, or none, and never an option.
    git(work, 'update-ref', 'refs/heads/--all', 'main');
    await expect(readBranchPreview(engine, { branch: '--all' })).resolves.toMatchObject({
      branch: '--all',
    });

    const refused = async (branch: string) =>
      readBranchCommits(engine, { branch, range: 'branch' }).then(
        () => 'read',
        ({ code }: { code: string }) => code,
      );
    for (const name of [
      '',
      'main~1',
      'main^{}',
      'a..b',
      '*',
      'a b',
      'x\0y',
      'x\ny',
      '/main',
      '@{-1}',
    ]) {
      expect([name, await refused(name)]).toEqual([name, 'BRANCH_UPDATE_INVALID']);
    }

    for (const name of [
      'v1',
      'HEAD',
      'MAIN',
      'feature',
      'origin/main',
      'refs/heads/main',
      '../tags/v1',
      '--help',
      git(work, 'rev-parse', 'main'),
    ]) {
      const code = name.startsWith('..') ? 'BRANCH_UPDATE_INVALID' : 'BRANCH_UPDATE_NOT_FOUND';
      expect([name, await refused(name)]).toEqual([name, code]);
    }

    expect(await refused('alias')).toBe('BRANCH_UPDATE_UNAVAILABLE');
    // The same refusals in the terms of the commit reads.
    const open = (branch: string) =>
      readCommitChanges(engine, undefined, { branch }, 'a'.repeat(40), hidden, 'branch');
    await expect(open('a..b')).rejects.toMatchObject({ code: 'DOCUMENT_OPERATION_INVALID' });
    await expect(open('v1')).rejects.toMatchObject({
      code: 'COMMIT_NOT_FOUND',
      details: { cause: 'branch-not-found' },
    });
    await expect(open('alias')).rejects.toMatchObject({
      code: 'SPEC_SOURCE_UNAVAILABLE',
      details: { cause: 'branch-unavailable' },
    });
  });
});

const createIn = async (title: string, operationId: string) => {
  const { specId, workspaceRoot } = await createSpecificationForTesting(engine, {
    ...{ operationId, title, created: '2026-12-31' },
    archetype: { id: 'minimal', version: 1 },
    target: { kind: 'new-worktree', baseRef: 'main' },
  });

  return {
    specId,
    workspaceRoot,
    ref: { branch: git(workspaceRoot, 'symbolic-ref', '--short', 'HEAD') },
  };
};

it('says nothing of the Specification of a branch, and names it for the check of its files', async () => {
  const { specId, workspaceRoot, ref } = await createIn(
    'Known here',
    '3f0f5f5e-5a0e-4c1f-9d0e-0f5b7f3f1a11',
  );
  const read = () =>
    runBranchRead(async () => [
      await readBranchRemoteState(engine, ref, { commits: false }),
      await readBranchPreview(engine, ref),
      await readBranchWorktree(engine, ref),
    ]);
  expect(JSON.stringify(await read())).not.toContain(specId);
  await without(read());
  expect(await readCheckoutSpecifications(engine, ref)).toEqual([specId]);
  expect(await readBranchWorktree(engine, ref)).toMatchObject({
    state: 'present',
    worktree: { name: basename(workspaceRoot), managed: true },
    uncommittedFiles: 0,
  });
}, 30_000);

it('names a Specification whose files were deleted, until it is in the archive', async () => {
  const { specId, workspaceRoot, ref } = await createIn(
    'Deleted',
    '3f0f5f5e-5a0e-4c1f-9d0e-0f5b7f3f1a13',
  );
  const records = join(workspaceRoot, 'specs', 'active');
  const [slug] = await readdir(records);
  const archived = join(work, 'specs', 'archive', slug!);
  await cp(join(records, slug!), archived, { recursive: true });
  await rm(join(records, slug!), { recursive: true });
  try {
    expect(await readCheckoutSpecifications(engine, ref)).toEqual([]);
  } finally {
    await rm(join(work, 'specs'), { recursive: true });
  }

  expect(await readCheckoutSpecifications(engine, ref)).toEqual([specId]);
  expect((await readWorktreeChanges(engine, ref, hidden)).files).not.toHaveLength(0);
  // Create needs the files of every Specification.
  git(workspaceRoot, 'checkout', '-q', '--', '.');
}, 30_000);

// The last one with a Specification: Create needs to know every checkout.
it('names a Specification whose checkout SpecFlow no longer knows', async () => {
  const { specId, workspaceRoot, ref } = await createIn(
    'Cleaned',
    '3f0f5f5e-5a0e-4c1f-9d0e-0f5b7f3f1a12',
  );
  // It also deletes what tells SpecFlow which checkout this is.
  git(workspaceRoot, 'clean', '-fdxq');
  const checkout = await readBranchWorktree(engine, ref);
  expect(checkout).toMatchObject({ state: 'present', worktree: { managed: false } });
  expect(checkout).not.toHaveProperty('worktree.workspaceId');
  expect(await readCheckoutSpecifications(engine, ref)).toEqual([specId]);
}, 30_000);

it('refuses with Git off', async () => {
  const off = join(sandbox, 'off');
  git(sandbox, 'init', '-q', '-b', 'main', off);
  await mkdir(join(off, '.nevo'));
  await writeFile(join(off, '.gitignore'), '.nevo/local/\n');
  await writeFile(join(off, '.nevo/config.yaml'), 'runtime: {}\n');
  git(
    off,
    '-c',
    'user.name=T',
    '-c',
    'user.email=t@e.org',
    'commit',
    '-q',
    '--allow-empty',
    '-m',
    'x',
  );
  await bootstrapProjectHome(off);
  const without = await openSpecFlowEngine({ cwd: off });
  const ref = { branch: 'main' };
  await expect(readBranchPreview(without, ref)).rejects.toMatchObject({
    code: 'BRANCH_UPDATE_GIT_OFF',
  });
  await expect(readWorktreeChanges(without, ref, hidden)).rejects.toMatchObject({
    code: 'SPEC_SOURCE_UNAVAILABLE',
    details: { cause: 'git-off' },
  });
});
