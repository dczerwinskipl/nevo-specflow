// Real Git, one small repository, with a content filter that never ends on its own.
import { execFileSync } from 'node:child_process';
import { subscribe, unsubscribe } from 'node:diagnostics_channel';
import { existsSync, readFileSync } from 'node:fs';
import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  realpath,
  rm,
  utimes,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { withProjectControlLock } from '../project/control-lock';
import { isReadRequest, runReadRequest } from '../project/request-verification-memo';
import { bootstrapProjectHome } from '../testing';
import { askGitOnce } from './ask-once';
import {
  ClientLeftError,
  ClientRead,
  runClientRead,
  runSharedWork,
  WorkTally,
} from './client-read';
import { executeGitMutation } from './mutation';
import { executeGit } from './process';
import { runningGitProcesses } from './process-shared';

let root = '';
let started = 0;
const count = () => void (started += 1);
const git = (...args: string[]) =>
  execFileSync('git', args, { cwd: root, encoding: 'utf8', windowsHide: true }).trim();

beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), 'git-client-read-')));
  git('init', '-q');
  git('config', 'user.name', 'Test');
  git('config', 'user.email', 'test@example.invalid');
  await writeFile(join(root, 'a.txt'), 'one\n');
  git('add', '.');
  git('commit', '-qm', 'first');
  started = 0;
  subscribe('nevo.specflow.engine.git-process', count);
});

afterEach(async () => {
  unsubscribe('nevo.specflow.engine.git-process', count);
  await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

/** `git status` runs until it is ended: it waits for the filter, whose PID the function returns. */
async function holdStatus(): Promise<() => number | undefined> {
  const pid = join(root, '.git', 'filter-pid');
  const script = join(root, '.git', 'filter.cjs');
  await writeFile(
    script,
    `require('node:fs').writeFileSync(${JSON.stringify(pid)}, String(process.pid)); setInterval(() => {}, 1000);`,
  );
  const quoted = (path: string) => `"${path.replaceAll('\\', '/')}"`;
  git('config', 'filter.held.clean', `${quoted(process.execPath)} ${quoted(script)}`);
  await writeFile(join(root, '.git', 'info', 'attributes'), 'a.txt filter=held\n');
  // The same size and another time: Git has to read the content to know.
  await utimes(join(root, 'a.txt'), new Date('2021-01-01'), new Date('2021-01-01'));

  return () => (existsSync(pid) ? Number(readFileSync(pid, 'utf8')) || undefined : undefined);
}

function runs(pid: number): boolean {
  try {
    process.kill(pid, 0);

    return true;
  } catch {
    return false;
  }
}

const status = () => executeGit(root, ['status', '--porcelain=v1']);

it('ends the running Git and what it started, and leaves no lock and the same index', async () => {
  const filter = await holdStatus();
  const index = await readFile(join(root, '.git', 'index'));
  const read = new ClientRead();
  const reading = runClientRead(read, status);
  const settled = reading.catch((error: unknown) => error);
  const pid = await vi.waitUntil(filter, { timeout: 10_000 });
  expect(runs(pid)).toBe(true);

  read.leave();

  expect(await settled).toBeInstanceOf(ClientLeftError);
  await vi.waitFor(() => expect(runs(pid)).toBe(false), { timeout: 5_000 });
  await vi.waitFor(() => expect(runningGitProcesses()).toBe(0), { timeout: 5_000 });
  expect((await readdir(join(root, '.git'))).filter((name) => name.endsWith('.lock'))).toEqual([]);
  expect((await readFile(join(root, '.git', 'index'))).equals(index)).toBe(true);

  // Nothing else of that read starts, and the reads of others go on.
  const before = started;
  await expect(runClientRead(read, status)).rejects.toBeInstanceOf(ClientLeftError);
  expect(started).toBe(before);
  git('config', '--unset', 'filter.held.clean');
  expect(await runClientRead(new ClientRead(), status)).toMatchObject({ exitCode: 0 });
});

it('ends neither a command that changes the repository nor shared work', async () => {
  const read = new ClientRead();
  read.leave();

  const changed = await runClientRead(read, () =>
    executeGitMutation(root, ['update-ref', 'refs/heads/other', 'HEAD']),
  );
  expect(changed.exitCode).toBe(0);
  expect(git('rev-parse', 'other')).toBe(git('rev-parse', 'HEAD'));

  const shared = await runClientRead(read, () => runSharedWork(status));
  expect(shared.exitCode).toBe(0);

  // It verifies by itself too: what a request may leave out is for that request alone.
  const isRead = () => Promise.resolve(isReadRequest());
  expect(await runReadRequest(async () => [await isRead(), await runSharedWork(isRead)])).toEqual([
    true,
    false,
  ]);
});

it('answers one read from the first time, until a command of its own changes the repository', async () => {
  const other = async () =>
    (await executeGit(root, ['rev-parse', '--verify', '--quiet', 'other'])).stdout.trim();
  await askGitOnce(async () => {
    expect([await other(), await other()]).toEqual(['', '']);
    expect(started).toBe(1);
    await executeGitMutation(root, ['update-ref', 'refs/heads/other', 'HEAD']);
    expect(await other()).toBe(git('rev-parse', 'HEAD'));
    // Another checkout, or other input, is another question.
    await executeGit(join(root, '.git'), ['rev-parse', 'HEAD']);
    await executeGit(root, ['rev-parse', 'HEAD']);
    expect(started).toBe(5);
  });
});

it('stops waiting for the control lock, and releases one it holds for the next reader', async () => {
  await mkdir(join(root, '.nevo'));
  await writeFile(join(root, '.gitignore'), '.nevo/local/\n');
  await writeFile(join(root, '.nevo', 'config.yaml'), 'runtime: {}\n');
  const { context } = await bootstrapProjectHome(root);
  const locked = (read: ClientRead, action: () => Promise<unknown>) =>
    runClientRead(read, () => runReadRequest(() => withProjectControlLock(context, action))).catch(
      (error: unknown) => error,
    );
  const holder = new ClientRead();
  const waiter = new ClientRead();
  let inside: () => void = () => undefined;
  let goOn: () => void = () => undefined;
  const entered = new Promise<void>((resolve) => (inside = resolve));
  const held = locked(holder, async () => {
    inside();
    await new Promise<void>((resolve) => (goOn = resolve));

    return status();
  });
  await entered;

  const action = vi.fn(() => Promise.resolve('waiter'));
  const waiting = locked(waiter, action);
  await vi.waitUntil(() => waiter.lock.running === 1);
  waiter.leave();
  expect(await waiting).toBeInstanceOf(ClientLeftError);
  expect(action).not.toHaveBeenCalled();
  expect(waiter.lock.ms).toBeGreaterThan(0);

  const next = locked(new ClientRead(), () => Promise.resolve('next'));
  holder.leave();
  goOn();
  expect(await held).toBeInstanceOf(ClientLeftError);
  expect(await next).toBe('next');
}, 30_000);

it('counts the starts, the most at once and the time any of the work ran', () => {
  const now = vi.spyOn(performance, 'now');
  const at = (ms: number) => now.mockReturnValue(ms);
  const tally = new WorkTally();
  at(0);
  const first = tally.start();
  at(10);
  const second = tally.start();
  at(30);
  first();
  first();
  expect(tally).toMatchObject({ count: 2, running: 1, most: 2, ms: 30 });
  at(40);
  second();
  at(100);
  tally.start();
  at(105);
  expect(tally).toMatchObject({ count: 3, running: 1, most: 2, ms: 45 });
  now.mockRestore();
});
