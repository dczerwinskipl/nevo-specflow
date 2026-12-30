import { randomUUID } from 'node:crypto';
import { subscribe, unsubscribe } from 'node:diagnostics_channel';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { ClientLeftError, ClientRead, runClientRead } from '../../src/git/client-read';
import { runBranchRead } from '../../src/specs/branch-read';
import {
  fetchMergedHeads,
  pullBranch,
  pushBranch,
  readBranchRemoteState,
} from '../../src/specs/branch-remote';
import {
  readBranchCommits,
  readBranchUpdateStatus,
  updateBranch,
  type MergedChange,
} from '../../src/specs/branch-update';
import {
  readBranchComparison,
  readConflictPatches,
} from '../../src/specs/branch-update/comparison';
import { publishChangeRequestBranch, readNewChangeRequest } from '../../src/specs/change-requests';
import {
  bootstrapProjectHome,
  createSpecificationForTesting,
  installDefinitionsForTesting,
  openSpecFlowEngine,
  openWorkflow,
} from '../../src/testing';
import { commitStaged, createGitTestProject, git } from '../support/git-project';

/** While set, Git says the opposite of what it knows about two commits. */
let isLying = false;
vi.mock('../../src/git/process', async (original) => {
  const actual = await original<typeof import('../../src/git/process')>();

  return {
    ...actual,
    executeGit: async (...input: Parameters<typeof actual.executeGit>) => {
      const result = await actual.executeGit(...input);
      if (!isLying) {
        return result;
      }

      return input[1].includes('--is-ancestor')
        ? { ...result, exitCode: result.exitCode === 0 ? 1 : 0 }
        : input[1].includes('--left-right')
          ? { ...result, stdout: '0\t0\n' }
          : result;
    },
  };
});

/** Two places where `side` has `count` lines of its own, far from each other. */
const longFile = (side: string, count: number) => {
  const own = (from: number) =>
    Array.from({ length: count }, (_, line) => `${side} ${String(from + line)}`);
  const shared = Array.from({ length: 60 }, (_, line) => `shared ${String(line)}`);

  return [...own(0), ...shared, ...own(100), 'end', ''].join('\n');
};

/** What the Repository screen reads of a branch: how often it asks Git, and that it is never old. */

const cleanup: string[] = [];

async function put(root: string, path: string, content: string): Promise<void> {
  await mkdir(dirname(join(root, path)), { recursive: true });
  await writeFile(join(root, path), content);
  git(root, 'add', '-A');
  commitStaged(root, `change ${path}`);
}

/** Somebody else's commit on `ref` of the remote, with the files of `files`: by default no change. */
function commitOnRemote(remote: string, ref: string, files = ref): string {
  const identity = ['-c', 'user.name=Other', '-c', 'user.email=other@example.invalid'];
  const input = [`${files}^{tree}`, '-p', ref, '-m', 'Theirs'];
  const commit = git(remote, ...identity, 'commit-tree', ...input);
  git(remote, 'update-ref', ref.startsWith('refs/') ? ref : `refs/heads/${ref}`, commit);

  return commit;
}

/** A Specification on a branch of the project's checkout. */
async function openProject() {
  // Created without Git, which is the short way, and used with it.
  const work = await createGitTestProject('branch-read-', 'runtime: {}\n');
  const remote = `${work}-origin.git`;
  cleanup.push(work, remote);
  git(work, 'checkout', '-q', '-B', 'main');
  git(work, 'config', '--local', 'user.name', 'Owner');
  git(work, 'config', '--local', 'user.email', 'owner@example.invalid');
  const created = await bootstrapProjectHome(work);
  await installDefinitionsForTesting(created);
  const { specId } = await createSpecificationForTesting(created, {
    operationId: randomUUID(),
    title: 'Read often',
    created: '2026-12-29',
    archetype: { id: 'minimal', version: 1 },
    target: { kind: 'existing', workspaceId: created.workspace.workspaceId },
  });
  await put(
    work,
    '.nevo/config.yaml',
    'runtime: {}\ngit:\n  enabled: true\n  integrationTargetBranch: main\n',
  );
  const engine = await openSpecFlowEngine({ cwd: work });
  git(work, 'clone', '-q', '--bare', work, remote);
  git(work, 'remote', 'add', 'origin', remote);
  git(work, 'fetch', '-q', 'origin');
  git(work, 'checkout', '-q', '-b', 'feature/read-often');
  const merged: MergedChange[] = [];

  /** The host squashes the branch into main, with what somebody pushed there last. */
  const merge = async ({ pushedByOthers = false } = {}) => {
    const number = String(merged.length + 1);
    await put(work, `part-${number}.txt`, `${number}\n`);
    const headRef = `refs/pull/${number}/head`;
    git(work, 'push', '-q', 'origin', `HEAD:${headRef}`);
    let headCommit = git(work, 'rev-parse', 'HEAD');
    if (pushedByOthers) {
      headCommit = commitOnRemote(remote, headRef);
    }

    // The branch has all of main, except for the squash commits themselves.
    const mergeCommit = commitOnRemote(remote, 'main', headRef);
    git(work, 'fetch', '-q', 'origin');
    merged.push({ reference: `#${number}`, headRef, headCommit, mergeCommit, base: 'main' });
  };

  /** As the Runtime reads it. */
  const status = (changes: readonly MergedChange[] = merged) =>
    runBranchRead(() =>
      readBranchUpdateStatus(engine, specId, 'integration', async () => {
        await fetchMergedHeads(engine, specId, changes);

        return [...changes];
      }),
    );
  const preview = async (changes?: readonly MergedChange[]) => {
    const read = await status(changes);
    if (read.kind !== 'preview') {
      throw new Error('An update is open.');
    }

    return read.preview;
  };

  return { remote, work, engine, specId, merged, merge, status, preview };
}

let commands: string[] = [];
const listener = (message: unknown) =>
  void commands.push((message as { readonly args: readonly string[] }).args.join(' '));

/** The Git commands of `work`. */
async function gitOf(work: () => Promise<unknown>): Promise<readonly string[]> {
  commands = [];
  await work();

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

  it('ask Git as often after three merged pull requests as after one', async () => {
    const { engine, specId, work, merged, merge, status } = project;
    // The first read of new merges, the next one, and the first one after a commit.
    const limits = { 0: [17, 14, 18], 1: [38, 23, 29], 3: [51, 23, 35] };
    for (const [number, most] of Object.entries(limits)) {
      while (merged.length < Number(number)) {
        await merge();
      }

      const reads = [await gitOf(() => status()), await gitOf(() => status())];
      await put(work, `next-${number}.txt`, 'next\n');
      reads.push(await gitOf(() => status()));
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
    expect((await gitOf(commits)).length).toBeLessThanOrEqual(6);
    await remote();
    expect((await gitOf(remote)).length).toBeLessThanOrEqual(13);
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

  it('find what only the remote had in the read that fetches it', async () => {
    const { merge, merged, preview, work } = project;
    await merge({ pushedByOthers: true });
    const { headCommit } = merged.at(-1)!;
    expect(() => git(work, 'cat-file', '-e', headCommit)).toThrow();

    const found = await preview();
    expect(git(work, 'cat-file', '-t', headCommit)).toBe('commit');
    expect(found).toMatchObject({
      relation: { behind: merged.length },
      merged: { references: merged.map(({ reference }) => reference) },
      blockers: [],
    });
    expect(found).not.toHaveProperty('mergedUnknown');
  });

  it('keep nothing partial of a read whose client left', async () => {
    const { merged, preview, work } = project;
    await put(work, 'left.txt', 'left\n');
    const read = new ClientRead();
    const leave = () => {
      if (read.git.count === 12) {
        read.leave();
      }
    };

    subscribe('nevo.specflow.engine.git-process', leave);
    try {
      await expect(runClientRead(read, () => preview())).rejects.toBeInstanceOf(ClientLeftError);
    } finally {
      unsubscribe('nevo.specflow.engine.git-process', leave);
    }

    expect(await preview()).toMatchObject({
      head: git(work, 'rev-parse', 'HEAD'),
      relation: { behind: merged.length },
      merged: { references: merged.map(({ reference }) => reference) },
      blockers: [],
    });
  });

  it('show at once what another program did to the repository', async () => {
    const { remote, work } = project;
    const preview = () => project.preview([]);
    const head = () => git(work, 'rev-parse', 'HEAD');
    const branch = git(work, 'branch', '--show-current');
    const start = await preview();
    const ahead = start.relation!.ahead;

    await put(work, 'more.txt', 'more\n');
    expect(await preview()).toMatchObject({ head: head(), relation: { ahead: ahead + 1 } });

    git(work, 'reset', '-q', '--hard', 'HEAD~1');
    expect(await preview()).toEqual(start);

    await writeFile(join(work, 'more.txt'), 'not committed\n');
    expect((await preview()).fingerprint).not.toBe(start.fingerprint);
    await rm(join(work, 'more.txt'));

    // Somebody else's commit, which only a fetch brings.
    const theirs = commitOnRemote(remote, 'main');
    git(work, 'fetch', '-q', 'origin');
    expect(await preview()).toMatchObject({
      integration: { commit: theirs },
      relation: { behind: start.relation!.behind + 1 },
    });

    git(work, 'checkout', '-q', '-b', 'another');
    git(work, 'rebase', '-q', 'origin/main');
    git(work, 'remote', 'add', 'copy', remote);
    git(work, 'fetch', '-q', 'copy');
    git(work, 'config', 'branch.main.remote', 'copy');
    expect(await preview()).toMatchObject({
      branch: 'another',
      head: head(),
      integration: { remote: 'copy' },
      relation: { behind: 0, upToDate: true, mergeBase: theirs },
    });
    git(work, 'remote', 'remove', 'copy');
    expect((await preview()).integration?.remote).not.toBe('copy');

    git(work, 'checkout', '-q', branch);
  });

  it('compare the same commits once, and show the files the merge would stop at', async () => {
    const { engine, specId, work, remote, merged } = project;
    const branch = git(work, 'branch', '--show-current');
    const main = git(remote, 'rev-parse', 'main');
    git(work, 'checkout', '-q', '-b', 'theirs', 'origin/main');
    await put(work, 'clash.txt', 'theirs\n');
    await put(work, 'secret.env', 'theirs\n');
    await put(work, 'long.txt', longFile('theirs', 2));
    git(work, 'push', '-q', 'origin', 'theirs:main');
    git(work, 'checkout', '-q', branch);
    await put(work, 'secret.env', 'ours\n');
    await put(work, 'clash.txt', 'ours\n');
    await put(work, 'long.txt', longFile('ours', 20));

    const compare = () => runBranchRead(() => readBranchComparison(engine, specId, merged));
    const [comparison, atTheSameTime] = await Promise.all([compare(), compare()]);
    expect(atTheSameTime).toEqual(comparison);
    expect(comparison).toMatchObject({
      head: git(work, 'rev-parse', branch),
      tip: git(work, 'rev-parse', 'theirs'),
      conflicts: { state: 'exact', paths: ['clash.txt', 'long.txt', 'secret.env'], total: 3 },
    });
    const again = await gitOf(compare);
    expect(again.filter((command) => /merge-tree|rev-list/u.test(command))).toEqual([]);
    // Attributes that are in no commit decide the merge, too.
    const attributes = git(work, 'rev-parse', '--git-path', 'info/attributes');
    await writeFile(join(work, attributes), 'clash.txt merge=union\n');
    expect((await compare()).conflicts).toMatchObject({
      paths: ['long.txt', 'secret.env'],
    });
    await rm(join(work, attributes));

    const { head, tip } = comparison;
    const patches = (request: { readonly head: string }) =>
      runBranchRead(() =>
        readConflictPatches(
          engine,
          specId,
          merged,
          { tip, paths: ['clash.txt', 'secret.env', 'left.txt', 'long.txt'], ...request },
          () => Promise.resolve((path) => path.endsWith('.env')),
        ),
      );
    const { files } = await patches({ head });
    expect(files).toMatchObject([
      { path: 'clash.txt', state: 'patch' },
      { path: 'secret.env', state: 'missing' },
      { path: 'left.txt', state: 'missing' },
      { path: 'long.txt', state: 'patch' },
    ]);
    // Both conflicts with all of our lines, and not the unchanged ones between them.
    const long = (files[3] as { readonly patch: string }).patch;
    expect(long.match(/^ ours \d+$/gmu)).toHaveLength(40);
    expect(long.match(/^\+(?:<{7}|={7}|>{7})/gmu)).toHaveLength(6);
    expect(long.match(/^@@ /gmu)).toHaveLength(2);
    expect((files[0] as { readonly patch: string }).patch).toMatch(
      /\+<<<<<<< .*\n ours\n\+=======\n\+theirs\n\+>>>>>>> /u,
    );
    await put(work, 'moved-on.txt', 'moved on\n');
    await expect(patches({ head })).rejects.toMatchObject({ code: 'BRANCH_UPDATE_STALE' });

    git(work, 'reset', '-q', '--hard', 'HEAD~4');
    git(work, 'branch', '-q', '-D', 'theirs');
    git(work, 'push', '-q', '-f', 'origin', `${main}:refs/heads/main`);
    git(work, 'fetch', '-q', 'origin');
  });

  it('compare for as long as one of the clients waits', async () => {
    const { engine, specId, work, merged, merge } = project;
    // Without one the tip is in the branch, and nothing has to be merged.
    await merge();
    const compare = (read: ClientRead) =>
      runClientRead(read, () => runBranchRead(() => readBranchComparison(engine, specId, merged)));
    /** Reads for two clients, of which `leaving` leave in the middle of it. */
    const readBoth = async (leaving: readonly number[]) => {
      const clients = [new ClientRead(), new ClientRead()];
      commands = [];
      const leave = () => {
        if (commands.filter((command) => command.includes('merge-tree')).length === 1) {
          leaving.forEach((index) => clients[index]!.leave());
        }
      };

      subscribe('nevo.specflow.engine.git-process', leave);
      try {
        return await Promise.allSettled(clients.map(compare));
      } finally {
        unsubscribe('nevo.specflow.engine.git-process', leave);
      }
    };

    await put(work, 'one-left.txt', 'one\n');
    const [first, second] = await readBoth([0]);
    expect(first).toMatchObject({ status: 'rejected', reason: { name: 'ClientLeftError' } });
    expect(second).toMatchObject({
      status: 'fulfilled',
      value: { head: git(work, 'rev-parse', 'HEAD'), integration: { state: 'changes' } },
    });
    const whole = commands.length;

    await put(work, 'both-left.txt', 'both\n');
    for (const result of await readBoth([0, 1])) {
      expect(result).toMatchObject({ status: 'rejected', reason: { name: 'ClientLeftError' } });
    }

    // Long enough for the rest of it, and for a rejection that nobody handles to fail the run.
    const atLeave = commands.length;
    await new Promise((resolve) => setTimeout(resolve, 1_500));
    expect(commands.length).toBe(atLeave);
    expect(atLeave).toBeLessThan(whole);
    // Nobody gets the read that was given up.
    expect(await compare(new ClientRead())).toMatchObject({
      head: git(work, 'rev-parse', 'HEAD'),
      conflicts: { state: 'none' },
    });
  });

  // Last: what it makes the reads keep is wrong.
  it('leave no answer to an operation, so a wrong one that was kept changes nothing', async () => {
    const { engine, specId, work, remote, merged, preview } = project;
    const branch = git(work, 'branch', '--show-current');
    const head = () => git(work, 'rev-parse', 'HEAD');
    const relation = () =>
      runBranchRead(async () => {
        const state = await readBranchRemoteState(engine, specId, { commits: false, merged });

        return state.remote === null ? undefined : state.branch?.state;
      });
    const creatable = () => runBranchRead(() => readNewChangeRequest(engine, specId, merged));
    /** The reads keep what is wrong, and still say it when Git tells the truth again. */
    const mislead = async <T>(read: () => Promise<T>): Promise<T> => {
      isLying = true;
      try {
        await read();
      } finally {
        isLying = false;
      }

      return read();
    };

    git(work, 'push', '-q', 'origin', branch);
    await put(work, 'pushed.txt', 'pushed\n');
    expect(await mislead(relation)).toBe('in-sync');
    expect(await pushBranch(engine, { specId, branch, head: head(), merged })).toMatchObject({
      pushed: true,
      state: { branch: { state: 'in-sync' } },
    });
    expect(git(remote, 'rev-parse', branch)).toBe(head());

    const theirs = commitOnRemote(remote, branch);
    git(work, 'fetch', '-q', 'origin');
    expect(await mislead(relation)).toBe('in-sync');
    expect(await pullBranch(engine, { specId, branch, head: head(), merged })).toMatchObject({
      result: { moved: true },
    });
    expect(head()).toBe(theirs);

    expect(await mislead(creatable)).not.toBe('update-first');
    await expect(
      publishChangeRequestBranch(engine, { specId, branch, head: head(), base: 'main', merged }),
    ).rejects.toMatchObject({ code: 'CHANGE_REQUEST_UNAVAILABLE', reason: 'update-first' });

    const wrong = await mislead(() => preview());
    expect(wrong.relation?.upToDate).toBe(true);
    const commandsOfUpdate = await gitOf(() =>
      expect(
        updateBranch(engine, {
          specId,
          operationId: randomUUID(),
          base: 'git',
          previewFingerprint: wrong.fingerprint,
          merged,
        }),
      ).rejects.toMatchObject({
        code: 'BRANCH_UPDATE_STALE',
        details: { preview: { relation: { upToDate: false } } },
      }),
    );
    // What an operation proves the checkout with, and no read does.
    expect(commandsOfUpdate.some((command) => command.includes('worktree list'))).toBe(true);
  });
});
