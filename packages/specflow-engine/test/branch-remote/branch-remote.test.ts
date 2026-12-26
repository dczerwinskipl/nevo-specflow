import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { readBranchAgainstRemote } from '../../src/specs/branch-remote/state';
import { createGitRemotePort } from '../../src/version-control/remote/git-adapter';

const port = createGitRemotePort();
const origin = { name: 'origin' };
let sandbox: string;
let bare: string;
let work: string;
let colleague: string;

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

async function commit(root: string, path: string, content: string): Promise<void> {
  await mkdir(dirname(join(root, path)), { recursive: true });
  await writeFile(join(root, path), content);
  git(root, 'add', '--', path);
  git(root, 'commit', '-m', `change ${path}`);
}

function configure(root: string): void {
  git(root, 'config', 'user.name', 'Test');
  git(root, 'config', 'user.email', 'test@example.org');
  git(root, 'config', 'core.hooksPath', join(sandbox, 'no-hooks'));
}

const read = () =>
  readBranchAgainstRemote(work, 'origin', { integration: 'main', occupants: [], commits: true });

beforeEach(async () => {
  sandbox = await realpath(await mkdtemp(join(tmpdir(), 'nevo-branch-remote-')));
  bare = join(sandbox, 'origin.git');
  work = join(sandbox, 'work');
  colleague = join(sandbox, 'colleague');
  git(sandbox, 'init', '--bare', '-b', 'main', bare);
  git(sandbox, 'init', '-b', 'main', work);
  configure(work);
  git(work, 'remote', 'add', 'origin', bare);
  await commit(work, 'app.txt', 'base\n');
  git(work, 'push', 'origin', 'main');
  git(sandbox, 'clone', bare, colleague);
  configure(colleague);
});

afterEach(() => rm(sandbox, { recursive: true, force: true }));

describe('a branch against its remote', () => {
  it('goes from unpublished to in-sync, to-push, to-pull and diverged', async () => {
    git(work, 'switch', '-c', 'feature/a');
    await commit(work, 'specs/active/a/spec.md', 'record\n');
    await commit(work, 'app.txt', 'code\n');
    git(work, 'switch', '-c', 'side', 'main');
    await commit(work, 'side.txt', 'side\n');
    git(work, 'switch', 'feature/a');
    git(work, 'merge', '--no-ff', '-m', 'merge side', 'side');

    // Two commits change code, one only a record, one is a merge.
    const unpublished = await read();
    expect(unpublished.branch).toMatchObject({
      name: 'feature/a',
      head: git(work, 'rev-parse', 'HEAD'),
      state: 'unpublished',
      outgoing: { code: 3, records: 1 },
      incoming: { total: 0, commits: [] },
    });
    expect(unpublished.branch?.outgoing.commits?.[0]).toMatchObject({
      subject: 'merge side',
      merge: true,
    });

    git(work, 'push', 'origin', 'feature/a');
    expect((await read()).branch).toMatchObject({
      state: 'in-sync',
      outgoing: { code: 0, records: 0, commits: [] },
    });

    await commit(work, 'app.txt', 'more\n');
    expect((await read()).branch).toMatchObject({ state: 'to-push', outgoing: { code: 1 } });

    git(colleague, 'fetch', 'origin');
    git(colleague, 'switch', 'feature/a');
    await commit(colleague, 'theirs.txt', 'theirs\n');
    git(colleague, 'push', 'origin', 'feature/a');
    expect(await port.fetch(work, origin)).toEqual({ ok: true });
    const diverged = await read();
    expect(diverged.branch).toMatchObject({ state: 'diverged', incoming: { total: 1 } });
    expect(diverged.branch?.incoming.commits).toEqual([
      expect.objectContaining({ subject: 'change theirs.txt' }),
    ]);

    git(work, 'reset', '--hard', 'HEAD~1');
    expect((await read()).branch).toMatchObject({ state: 'to-pull', outgoing: { code: 0 } });
  });

  it('fetches without moving a local branch or a file, whatever refspec is configured', async () => {
    git(work, 'config', 'remote.origin.fetch', '+refs/*:refs/*');
    git(work, 'config', 'branch.main.remote', 'origin');
    await commit(work, 'own.txt', 'own\n');
    await commit(colleague, 'theirs.txt', 'theirs\n');
    git(colleague, 'tag', 'v1');
    git(colleague, 'push', 'origin', 'main', 'v1');
    const local = () => [
      git(work, 'for-each-ref', 'refs/heads', 'refs/tags'),
      git(work, 'status', '--porcelain'),
    ];
    const before = local();

    expect(await port.describe(work, 'main')).toEqual(origin);
    expect(await port.fetch(work, origin)).toEqual({ ok: true });

    expect(local()).toEqual(before);
    expect((await read()).integration).toEqual({
      branch: 'main',
      ref: 'origin/main',
      local: { ahead: 1, behind: 1 },
    });
  });

  it('forgets a branch deleted on the remote, and keeps the last state when it cannot fetch', async () => {
    git(work, 'switch', '-c', 'feature/a');
    git(work, 'push', 'origin', 'feature/a');
    expect((await read()).branch?.state).toBe('in-sync');

    git(bare, 'update-ref', '-d', 'refs/heads/feature/a');
    await port.fetch(work, origin);
    expect((await read()).branch?.state).toBe('unpublished');

    await rename(bare, `${bare}.gone`);
    expect(await port.fetch(work, origin)).toMatchObject({
      ok: false,
      failure: { kind: 'other', detail: expect.stringContaining('origin.git') as string },
    });
    expect((await read()).integration).toMatchObject({ local: { ahead: 0, behind: 0 } });
  });
});
