import { subscribe, unsubscribe } from 'node:diagnostics_channel';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { ProjectHomeError } from '../project/home/error';
import { ClientLeftError, ClientRead, runClientRead } from './client-read';
import { executeGitMutation } from './mutation';
import { executeGit } from './process';

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 250 });
  }
});

function createRepo(): string {
  const dir = mkdtempSync(join(tmpdir(), 'specflow-coalesce-'));
  dirs.push(dir);
  execFileSync('git', ['init', '-b', 'main'], { cwd: dir });
  execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: dir });
  execFileSync('git', ['config', 'user.name', 'Test'], { cwd: dir });
  writeFileSync(join(dir, 'a.txt'), 'v1\n', 'utf8');
  execFileSync('git', ['add', 'a.txt'], { cwd: dir });
  execFileSync('git', ['commit', '-m', 'init'], { cwd: dir });

  return dir;
}

async function countGit<T>(work: () => Promise<T>): Promise<{ result: T; spawns: string[][] }> {
  const spawns: string[][] = [];
  const listener = (msg: unknown) => {
    spawns.push([...(msg as { args: readonly string[] }).args]);
  };

  subscribe('nevo.specflow.engine.git-process', listener);
  try {
    return { result: await work(), spawns };
  } finally {
    unsubscribe('nevo.specflow.engine.git-process', listener);
  }
}

function waitForNextGitSpawn(predicate: (args: readonly string[]) => boolean): Promise<void> {
  return new Promise((resolve) => {
    const listener = (msg: unknown) => {
      const args = (msg as { args: readonly string[] }).args;
      if (predicate(args)) {
        unsubscribe('nevo.specflow.engine.git-process', listener);
        resolve();
      }
    };

    subscribe('nevo.specflow.engine.git-process', listener);
  });
}

describe('in-flight Git read coalescing (#615)', () => {
  it('What: explicit opt-in requirement; When: 2 concurrent callers run executeGit without coalesce: true; Expected: spawns 2 separate Git processes', async () => {
    const dir = createRepo();
    const { spawns } = await countGit(() =>
      Promise.all([
        executeGit(dir, ['rev-parse', '--verify', 'HEAD']),
        executeGit(dir, ['rev-parse', '--verify', 'HEAD']),
      ]),
    );

    expect(spawns).toHaveLength(2);
  });

  it('What: concurrent identical opted-in reads; When: 3 independent callers run executeGit with coalesce: true in parallel; Expected: spawns 1 Git process and returns identical output to all 3', async () => {
    const dir = createRepo();
    const { result, spawns } = await countGit(() =>
      Promise.all([
        executeGit(dir, ['rev-parse', '--verify', 'HEAD'], { coalesce: true }),
        executeGit(dir, ['rev-parse', '--verify', 'HEAD'], { coalesce: true }),
        executeGit(dir, ['rev-parse', '--verify', 'HEAD'], { coalesce: true }),
      ]),
    );

    expect(spawns).toHaveLength(1);
    expect(result[0].stdout).toBe(result[1].stdout);
    expect(result[1].stdout).toBe(result[2].stdout);
    expect(result[0].exitCode).toBe(0);
  });

  it('What: sequential reads after external mutation; When: external git commit runs between two executeGit calls; Expected: second read spawns a fresh process and observes new HEAD', async () => {
    const dir = createRepo();
    const first = await executeGit(dir, ['rev-parse', '--verify', 'HEAD'], { coalesce: true });

    writeFileSync(join(dir, 'a.txt'), 'v2\n', 'utf8');
    execFileSync('git', ['add', 'a.txt'], { cwd: dir });
    execFileSync('git', ['commit', '-m', 'second'], { cwd: dir });

    const { result: second, spawns } = await countGit(() =>
      executeGit(dir, ['rev-parse', '--verify', 'HEAD'], { coalesce: true }),
    );

    expect(spawns).toHaveLength(1);
    expect(second.stdout.trim()).not.toBe(first.stdout.trim());
  });

  it('What: ref-counted client cancellation and WorkTally accounting; When: first client leaves while second waits, and a third client already left before calling; Expected: left clients reject with ClientLeftError, WorkTally.running returns to 0 for all clients, and second succeeds', async () => {
    const dir = createRepo();
    const firstRead = new ClientRead();
    const secondRead = new ClientRead();
    const alreadyLeft = new ClientRead();
    alreadyLeft.leave();

    const p1 = runClientRead(firstRead, () =>
      executeGit(dir, ['rev-parse', '--verify', 'HEAD'], { coalesce: true }),
    );
    const p2 = runClientRead(secondRead, () =>
      executeGit(dir, ['rev-parse', '--verify', 'HEAD'], { coalesce: true }),
    );
    const p3 = runClientRead(alreadyLeft, () =>
      executeGit(dir, ['rev-parse', '--verify', 'HEAD'], { coalesce: true }),
    );

    firstRead.leave();

    await expect(p1).rejects.toBeInstanceOf(ClientLeftError);
    await expect(p3).rejects.toBeInstanceOf(ClientLeftError);
    const res2 = await p2;
    expect(res2.exitCode).toBe(0);
    expect(res2.stdout.trim()).toMatch(/^[0-9a-f]{40}$/u);
    expect(firstRead.git.running).toBe(0);
    expect(secondRead.git.running).toBe(0);
    expect(alreadyLeft.git.running).toBe(0);
  });

  it('What: repository pinning when joining in-flight read; When: checkout .git is replaced while a coalesced read is in flight; Expected: second caller rejects with PROJECT_HOME_MISMATCH', async () => {
    const dir = createRepo();
    const spawned = waitForNextGitSpawn((args) => args.includes('status'));
    const r1 = executeGit(dir, ['status', '--porcelain=v1', '-z'], { coalesce: true });
    await spawned;

    // Rename instead of deleting so the original .git inode stays occupied on Linux tmpfs/ext4.
    renameSync(join(dir, '.git'), join(dir, '.git-replaced'));
    execFileSync('git', ['init', '-b', 'main'], { cwd: dir });

    await expect(
      executeGit(dir, ['status', '--porcelain=v1', '-z'], { coalesce: true }),
    ).rejects.toBeInstanceOf(ProjectHomeError);
    await r1;
  });

  it('What: all waiters cancel; When: both concurrent coalesced clients leave before completion; Expected: both reject with ClientLeftError without unhandledRejection, WorkTally.running is 0, and a subsequent read spawns fresh', async () => {
    const dir = createRepo();
    const r1 = new ClientRead();
    const r2 = new ClientRead();

    const p1 = runClientRead(r1, () =>
      executeGit(dir, ['rev-parse', '--verify', 'HEAD'], { coalesce: true }),
    );
    const p2 = runClientRead(r2, () =>
      executeGit(dir, ['rev-parse', '--verify', 'HEAD'], { coalesce: true }),
    );

    r1.leave();
    r2.leave();

    await expect(p1).rejects.toBeInstanceOf(ClientLeftError);
    await expect(p2).rejects.toBeInstanceOf(ClientLeftError);
    expect(r1.git.running).toBe(0);
    expect(r2.git.running).toBe(0);

    const { result: next, spawns } = await countGit(() =>
      executeGit(dir, ['rev-parse', '--verify', 'HEAD'], { coalesce: true }),
    );
    expect(spawns).toHaveLength(1);
    expect(next.exitCode).toBe(0);
  });

  it('What: shared process failure; When: two concurrent coalesced reads exceed maxOutputBytes; Expected: both reject cleanly without unhandledRejection and a subsequent read with normal limit succeeds', async () => {
    const dir = createRepo();
    const p1 = executeGit(dir, ['rev-parse', '--verify', 'HEAD'], {
      coalesce: true,
      maxOutputBytes: 1,
    });
    const p2 = executeGit(dir, ['rev-parse', '--verify', 'HEAD'], {
      coalesce: true,
      maxOutputBytes: 1,
    });

    await expect(p1).rejects.toThrow(/safety limit/u);
    await expect(p2).rejects.toThrow(/safety limit/u);

    const next = await executeGit(dir, ['rev-parse', '--verify', 'HEAD'], { coalesce: true });
    expect(next.exitCode).toBe(0);
  });

  it('What: deterministic mutation invalidates in-flight coalescing; When: executeGitMutation starts after r1 spawns and r2 starts concurrently before r1 completes; Expected: r1 and r2 spawn 2 separate status processes (r2 does not join r1) and r2 sees b.txt', async () => {
    const dir = createRepo();
    const statusSpawned = waitForNextGitSpawn((args) => args.includes('status'));
    const { result, spawns } = await countGit(async () => {
      const r1 = executeGit(dir, ['status', '--porcelain=v1', '-z'], { coalesce: true });
      await statusSpawned;

      writeFileSync(join(dir, 'b.txt'), 'new\n', 'utf8');
      const mut = executeGitMutation(dir, ['add', 'b.txt']);
      const r2 = executeGit(dir, ['status', '--porcelain=v1', '-z'], { coalesce: true });

      const [res1, , res2] = await Promise.all([r1, mut, r2]);

      return { res1, res2 };
    });

    const statusSpawns = spawns.filter((args) => args.includes('status'));
    expect(statusSpawns).toHaveLength(2);
    expect(result.res2.stdout).toMatch(/(?:\?\?|A ) b\.txt\0/u);
  });

  it('What: post-mutation read isolation; When: executeGitMutation finishes after a pre-mutation read started; Expected: post-mutation read spawns a fresh process and observes the staged file', async () => {
    const dir = createRepo();
    const pre = executeGit(dir, ['status', '--porcelain=v1', '-z'], { coalesce: true });
    writeFileSync(join(dir, 'c.txt'), 'new\n', 'utf8');
    await executeGitMutation(dir, ['add', 'c.txt']);

    const { result: post, spawns } = await countGit(() =>
      executeGit(dir, ['status', '--porcelain=v1', '-z'], { coalesce: true }),
    );
    await pre;

    expect(spawns).toHaveLength(1);
    expect(post.stdout).toContain('A  c.txt');
  });

  it('What: non-coalesced object-writing reads; When: two concurrent executeGit calls pass makesObjects: true and coalesce: true; Expected: each spawns its own process without sharing', async () => {
    const dir = createRepo();
    const { spawns } = await countGit(() =>
      Promise.all([
        executeGit(dir, ['rev-parse', '--verify', 'HEAD'], { coalesce: true, makesObjects: true }),
        executeGit(dir, ['rev-parse', '--verify', 'HEAD'], { coalesce: true, makesObjects: true }),
      ]),
    );

    expect(spawns).toHaveLength(2);
  });
});
