import { randomUUID } from 'node:crypto';
import { subscribe, unsubscribe } from 'node:diagnostics_channel';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { ClientLeftError, ClientRead, runClientRead } from '../../src/git/client-read';
import { runBranchRead } from '../../src/specs/branch-read';
import { fetchMergedHeads, readBranchRemoteState } from '../../src/specs/branch-remote';
import {
  readBranchCommits,
  readBranchUpdateStatus,
  updateBranch,
  type MergedChange,
} from '../../src/specs/branch-update';
import {
  bootstrapProjectHome,
  createSpecificationForTesting,
  installDefinitionsForTesting,
  openWorkflow,
} from '../../src/testing';
import { commitStaged, createGitTestProject, git } from '../support/git-project';

/** What the Repository screen reads of a branch: how often it asks Git, and that it is never old. */

const cleanup: string[] = [];

async function put(root: string, path: string, content: string): Promise<void> {
  await mkdir(dirname(join(root, path)), { recursive: true });
  await writeFile(join(root, path), content);
  git(root, 'add', '-A');
  commitStaged(root, `change ${path}`);
}

/** A published Specification in its own worktree, with `main` in the project's checkout. */
async function openProject() {
  const root = await createGitTestProject('branch-read-', 'runtime: {}\n');
  cleanup.push(root);
  const remote = `${root}-origin.git`;
  cleanup.push(remote);
  git(root, 'branch', '-M', 'main');
  git(root, 'config', '--local', 'user.name', 'Owner');
  git(root, 'config', '--local', 'user.email', 'owner@example.invalid');
  git(root, 'init', '-q', '--bare', '-b', 'main', remote);
  git(root, 'remote', 'add', 'origin', remote);
  await put(
    root,
    '.nevo/config.yaml',
    'runtime: {}\ngit:\n  enabled: true\n  integrationTargetBranch: main\n',
  );
  const engine = await bootstrapProjectHome(root);
  await installDefinitionsForTesting(engine);
  const { workspaceRoot: work, specId } = await createSpecificationForTesting(engine, {
    operationId: randomUUID(),
    title: 'Read often',
    created: '2026-12-29',
    archetype: { id: 'minimal', version: 1 },
    target: { kind: 'new-worktree', baseRef: 'HEAD' },
  });
  cleanup.push(dirname(work));
  git(work, 'add', '-A');
  commitStaged(work, 'spec records');
  git(root, 'push', '-q', 'origin', 'main');
  const merged: MergedChange[] = [];

  /** The host squashes the branch into main, with what somebody pushed there last. */
  const merge = async ({ pushedByOthers = false } = {}) => {
    const number = String(merged.length + 1);
    await put(work, `part-${number}.txt`, `${number}\n`);
    const headRef = `refs/pull/${number}/head`;
    git(work, 'push', '-q', 'origin', `HEAD:${headRef}`);
    let headCommit = git(work, 'rev-parse', 'HEAD');
    if (pushedByOthers) {
      const identity = ['-c', 'user.name=Other', '-c', 'user.email=other@example.invalid'];
      headCommit = git(
        remote,
        ...[...identity, 'commit-tree', `${headCommit}^{tree}`, '-p', headCommit, '-m', 'Theirs'],
      );
      git(remote, 'update-ref', headRef, headCommit);
    }

    git(root, 'merge', '-q', '--squash', git(work, 'branch', '--show-current'));
    commitStaged(root, `Part ${number} (#${number})`);
    git(root, 'push', '-q', 'origin', 'main');
    const mergeCommit = git(root, 'rev-parse', 'main');
    merged.push({ reference: `#${number}`, headRef, headCommit, mergeCommit, base: 'main' });
  };

  /** As the Runtime reads it. */
  const status = () =>
    runBranchRead(() =>
      readBranchUpdateStatus(engine, specId, 'integration', async () => {
        await fetchMergedHeads(engine, specId, merged);

        return [...merged];
      }),
    );
  const preview = async () => {
    const read = await status();
    if (read.kind !== 'preview') {
      throw new Error('An update is open.');
    }

    return read.preview;
  };

  return { root, remote, work, engine, specId, merged, merge, status, preview };
}

let commands: string[] = [];
const listener = (message: unknown) =>
  void commands.push((message as { readonly args: readonly string[] }).args.join(' '));

/** The Git commands of one read. */
async function gitOf(read: () => Promise<unknown>): Promise<readonly string[]> {
  commands = [];
  await read();

  return commands;
}

describe('reads of a branch', { timeout: 120_000 }, () => {
  let project: Awaited<ReturnType<typeof openProject>>;
  beforeAll(async () => {
    project = await openProject();
    subscribe('nevo.specflow.engine.git-process', listener);
  }, 120_000);
  afterAll(async () => {
    unsubscribe('nevo.specflow.engine.git-process', listener);
    for (const root of cleanup.splice(0).reverse()) {
      await rm(root, { recursive: true, force: true, maxRetries: 6, retryDelay: 250 });
    }
  });

  it('ask Git as often after eight merged pull requests as after one', async () => {
    const { engine, specId, work, merged, merge, status } = project;
    // The first read of new merges, the next one, and the first and next one after a commit.
    const limits = { 0: [17, 15, 17, 15], 1: [37, 23, 28, 23], 8: [95, 23, 49, 23] };
    for (const [number, most] of Object.entries(limits)) {
      while (merged.length < Number(number)) {
        await merge();
      }

      const reads = [await gitOf(status), await gitOf(status)];
      await put(work, `next-${number}.txt`, 'next\n');
      reads.push(await gitOf(status), await gitOf(status));
      for (const [index, read] of reads.entries()) {
        expect(read.length, `read ${String(index)} with ${number}`).toBeLessThanOrEqual(
          most[index]!,
        );
        expect(new Set(read).size).toBe(read.length);
      }
    }

    const commits = () =>
      runBranchRead(() => readBranchCommits(engine, { specId, range: 'branch' }));
    const remote = () =>
      runBranchRead(() => readBranchRemoteState(engine, specId, { commits: true, merged }));
    await commits();
    expect((await gitOf(commits)).length).toBeLessThanOrEqual(5);
    await remote();
    expect((await gitOf(remote)).length).toBeLessThanOrEqual(12);
  });

  it('load the workflow definitions once, and the next read loads them again', async () => {
    const { engine } = project;
    const twice = async () => [await openWorkflow(engine), await openWorkflow(engine)] as const;
    const [first, second] = await runBranchRead(twice);
    expect(second.catalogue).toBe(first.catalogue);
    const [next] = await runBranchRead(twice);
    expect(next.catalogue).not.toBe(first.catalogue);
    // An operation loads them itself each time.
    const [one, another] = await twice();
    expect(another.catalogue).not.toBe(one.catalogue);
  });

  it('find a merged commit that only the remote had in the read that fetches it', async () => {
    const { merge, merged, preview, work } = project;
    await merge({ pushedByOthers: true });
    const { headCommit } = merged.at(-1)!;
    expect(() => git(work, 'cat-file', '-e', headCommit)).toThrow();

    const found = await preview();
    expect(git(work, 'cat-file', '-t', headCommit)).toBe('commit');
    expect(found.merged?.references).toContain(merged.at(-1)!.reference);
    expect(found).not.toHaveProperty('mergedUnknown');
    expect(await preview()).toEqual(found);
  });

  it('keep nothing partial of a read whose client left', async () => {
    const { merge, merged, preview } = project;
    for (const after of [5, 20]) {
      await merge();
      const read = new ClientRead();
      const leave = () => {
        if (read.git.count === after) {
          read.leave();
        }
      };

      subscribe('nevo.specflow.engine.git-process', leave);
      try {
        await expect(runClientRead(read, preview)).rejects.toBeInstanceOf(ClientLeftError);
      } finally {
        unsubscribe('nevo.specflow.engine.git-process', leave);
      }

      expect(await preview()).toMatchObject({
        relation: { behind: merged.length },
        merged: { references: merged.map(({ reference }) => reference) },
        blockers: [],
      });
    }
  });

  it('are never the preview or the proof an update goes by', async () => {
    const { engine, specId, work, merged, preview, status } = project;
    const read = await gitOf(status);
    const seen = await preview();
    await put(work, 'outside.txt', 'committed by another program\n');
    const update = (previewFingerprint: string) =>
      updateBranch(engine, {
        specId,
        operationId: randomUUID(),
        base: 'git',
        previewFingerprint,
        merged,
      });
    const refused = await gitOf(() =>
      expect(update(seen.fingerprint)).rejects.toMatchObject({ code: 'BRANCH_UPDATE_STALE' }),
    );
    const proof = /^(-c \S+ )*worktree list/u;
    expect(read.filter((command) => proof.test(command))).toEqual([]);
    expect(refused.some((command) => proof.test(command))).toBe(true);
  });

  it('show at once what another program did to the repository', async () => {
    const { root, remote, work, merged, preview } = project;
    const head = () => git(work, 'rev-parse', 'HEAD');
    const start = await preview();
    const ahead = start.relation!.ahead;

    await put(work, 'more.txt', 'more\n');
    expect(await preview()).toMatchObject({ head: head(), relation: { ahead: ahead + 1 } });

    git(work, 'reset', '-q', '--hard', 'HEAD~2');
    expect(await preview()).toMatchObject({ head: head(), relation: { ahead: ahead - 1 } });

    await writeFile(join(work, 'more.txt'), 'not committed\n');
    expect((await preview()).fingerprint).not.toBe(start.fingerprint);
    await rm(join(work, 'more.txt'));

    // Somebody else's commit, which only a fetch brings.
    const theirs = git(
      remote,
      ...['-c', 'user.name=Other', '-c', 'user.email=o@example.invalid'],
      'commit-tree',
      'main^{tree}',
      '-p',
      'main',
      '-m',
      'Theirs',
    );
    git(remote, 'update-ref', 'refs/heads/main', theirs);
    expect((await preview()).integration?.commit).not.toBe(theirs);
    git(work, 'fetch', '-q', 'origin');
    expect(await preview()).toMatchObject({
      integration: { commit: theirs },
      relation: { behind: merged.length + 1 },
    });

    git(work, 'checkout', '-q', '-b', 'another');
    expect((await preview()).branch).toBe('another');

    git(work, 'rebase', '-q', 'origin/main');
    expect(await preview()).toMatchObject({
      head: head(),
      relation: { behind: 0, upToDate: true, mergeBase: theirs },
    });

    git(root, 'remote', 'add', 'copy', remote);
    git(root, 'push', '-q', 'copy', `${theirs}~1:refs/heads/main`, '-f');
    git(root, 'config', 'branch.main.remote', 'copy');
    git(root, 'fetch', '-q', 'copy');
    expect((await preview()).integration).toMatchObject({ remote: 'copy' });
    git(root, 'remote', 'remove', 'copy');
    expect((await preview()).integration?.remote).not.toBe('copy');
  });
});
