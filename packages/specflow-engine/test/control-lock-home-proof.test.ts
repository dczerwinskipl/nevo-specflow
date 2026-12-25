import { randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { channel } from 'node:diagnostics_channel';
import { readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { promisify } from 'node:util';

import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  bootstrapProjectHome,
  inspectProjectControlLock,
  resolveProjectHome,
  withProjectControlLock,
} from '../src/testing';
import { withPatientProjectControlLock } from '../src/project/control-lock';
import {
  assertProjectHomeLockProof,
  captureProjectHomeLockProof,
} from '../src/project/home/lock-proof';
import { PROJECT_HOME_MARKER_RELATIVE_PATH } from '../src/project/home/home';
import { GIT_INSTANCE_SENTINEL_FILE } from '../src/project/git-instance';
import { createGitTestProject, git } from './support/git-project';

const execFileAsync = promisify(execFile);

const roots: string[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  for (const root of roots.splice(0).reverse()) {
    await rm(root, { recursive: true, force: true, maxRetries: 6, retryDelay: 250 });
  }
});

async function fixture() {
  const root = await createGitTestProject(
    'specflow-control-lock-p2-Ż ',
    'runtime: {}\ngit:\n  enabled: true\n',
  );
  roots.push(root);
  const engine = await bootstrapProjectHome(root);

  return { root, context: engine.context };
}

describe('a busy control lock in patient work', () => {
  /** Another section holds the lock; `later` lets the time of its waiters go on. */
  async function held() {
    const { context } = await fixture();
    const gate = Promise.withResolvers<void>();
    const entered = Promise.withResolvers<void>();
    const holder = withProjectControlLock(context, () => {
      entered.resolve();

      return gate.promise;
    });
    await entered.promise;
    const now = Date.now.bind(Date);
    let ahead = 0;
    vi.spyOn(Date, 'now').mockImplementation(() => now() + ahead);

    return {
      lock: () => withProjectControlLock(context, () => Promise.resolve('admitted')),
      /** Its waiters are at the lock file by now, and look at the clock again. */
      async later(ms: number) {
        await sleep(500);
        ahead += ms;
        await sleep(200);
      },
      async release() {
        gate.resolve();
        await holder;
      },
    };
  }

  const busy = { code: 'CONTROL_LOCK_BUSY' };

  it('is waited for longer than usual, in every section', async () => {
    const w = await held();
    const usual = expect(w.lock()).rejects.toMatchObject(busy);
    const { signal } = new AbortController();
    const patient = withPatientProjectControlLock(signal, async () => [
      await w.lock(),
      await w.lock(),
    ]);
    await w.later(10_000);
    await usual;
    await w.release();
    await expect(patient).resolves.toEqual(['admitted', 'admitted']);
  });

  it('is not waited for without end', async () => {
    const w = await held();
    const { signal } = new AbortController();
    const patient = expect(withPatientProjectControlLock(signal, w.lock)).rejects.toMatchObject(
      busy,
    );
    await w.later(61_000);
    await patient;
    await w.release();
  });

  it('is waited for as usual once the signal aborts, and by what the work left running', async () => {
    const w = await held();
    const closing = new AbortController();
    const patient = expect(
      withPatientProjectControlLock(closing.signal, w.lock),
    ).rejects.toMatchObject(busy);
    let left: Promise<unknown> | undefined;
    await withPatientProjectControlLock(new AbortController().signal, () => {
      left = expect(sleep(0).then(w.lock)).rejects.toMatchObject(busy);

      return Promise.resolve();
    });
    await w.later(10_000);
    await left;
    closing.abort();
    await patient;
    await w.release();
  });
});

describe('P2 Project Home lock filesystem-only post-acquisition proof', () => {
  it('admits an unchanged physical Project Home and retains the control-lock CAS boundary', async () => {
    const { context } = await fixture();
    const proof = await captureProjectHomeLockProof(context);
    await expect(assertProjectHomeLockProof(context, proof)).resolves.toBeUndefined();
    const run = () => Promise.resolve('writer-admitted');
    const admitted = await withProjectControlLock(context, run);
    expect(admitted).toBe('writer-admitted');
  });

  it('spawns Git only before entering the control lock', async () => {
    const { root, context } = await fixture();
    const gitProcessChannel = channel('nevo.specflow.engine.git-process');
    let spawns = 0;
    const observe = () => {
      spawns++;
    };

    gitProcessChannel.subscribe(observe);
    try {
      await resolveProjectHome({ cwd: root, projectRoot: root });
      const oneVerification = spawns;
      expect(oneVerification).toBeGreaterThan(0);
      spawns = 0;
      await withProjectControlLock(context, () => {
        expect(spawns).toBe(oneVerification);

        return Promise.resolve();
      });
      expect(spawns).toBe(oneVerification);
    } finally {
      gitProcessChannel.unsubscribe(observe);
    }
  });

  it('rejects changed home marker and physical Git instance with the pinned proof', async () => {
    const { root, context } = await fixture();
    const proof = await captureProjectHomeLockProof(context);
    const markerPath = join(root, PROJECT_HOME_MARKER_RELATIVE_PATH);
    const markerBytes = await readFile(markerPath, 'utf8');
    try {
      const marker = JSON.parse(markerBytes) as Record<string, unknown>;
      await writeFile(markerPath, JSON.stringify({ ...marker, projectId: randomUUID() }));
      await expect(assertProjectHomeLockProof(context, proof)).rejects.toThrow();
    } finally {
      await writeFile(markerPath, markerBytes);
    }

    const gitInstancePath = join(context.project.gitCommonDir, GIT_INSTANCE_SENTINEL_FILE);
    const instanceBytes = await readFile(gitInstancePath, 'utf8');
    try {
      const instance = JSON.parse(instanceBytes) as Record<string, unknown>;
      await writeFile(gitInstancePath, JSON.stringify({ ...instance, instanceId: randomUUID() }));
      await expect(assertProjectHomeLockProof(context, proof)).rejects.toThrow();
    } finally {
      await writeFile(gitInstancePath, instanceBytes);
    }

    await expect(assertProjectHomeLockProof(context, proof)).resolves.toBeUndefined();
  });

  it('detects changed Git worktree membership without invoking Git inside the lock', async () => {
    const { root, context } = await fixture();
    const proof = await captureProjectHomeLockProof(context);
    const linked = join(dirname(root), 'specflow-p2-new-worktree-' + randomUUID());
    roots.push(linked);
    git(root, 'worktree', 'add', '-q', '--detach', linked, 'HEAD');
    await expect(assertProjectHomeLockProof(context, proof)).rejects.toThrow(
      /physical|worktree|authority/iu,
    );
    // The new checkout is a valid member, but is not automatically a new home.
    const linkedContext = await resolveProjectHome({ cwd: linked, projectRoot: root });
    const result = await withProjectControlLock(linkedContext, () => Promise.resolve('linked'));
    expect(result).toBe('linked');
  });

  it('retries with a fresh proof when another call changes worktree membership first', async () => {
    const { root, context } = await fixture();
    const linked = join(dirname(root), 'specflow-p2-concurrent-worktree-' + randomUUID());
    roots.push(linked);

    // `first` pins its proof and acquires the lock before `worktreeAdded`, then waits for the
    // signal below before changing the physical worktree membership, so `second`'s own proof is
    // guaranteed to be pinned (while `first` already holds the lock) before that change lands.
    let releaseFirst!: () => void;
    const waitForSignal = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    const first = withProjectControlLock(context, async () => {
      await waitForSignal;
      await execFileAsync('git', ['worktree', 'add', '-q', '--detach', linked, 'HEAD'], {
        cwd: root,
      });

      return 'first';
    });

    for (;;) {
      if ((await inspectProjectControlLock(context)).status === 'held') {
        break;
      }

      await sleep(5);
    }

    // `second`'s own proof-capture (pure local fs reads, the first step of its attempt) starts
    // now, well before `first` is let through to add the worktree.
    const second = withProjectControlLock(context, () => Promise.resolve('second'), {
      waitMs: 3000,
    });
    await sleep(20);
    releaseFirst();

    expect(await Promise.all([first, second])).toEqual(['first', 'second']);
  });
});
