// The composed Runtime on a real connection, with real Git in one small repository.
import { execFileSync } from 'node:child_process';
import { subscribe, unsubscribe } from 'node:diagnostics_channel';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { get } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

import { currentClientRead, runningGitProcesses } from '@nevo/specflow-engine';
import { bootstrapProjectHome } from '@nevo/specflow-engine/testing';
import { expect, it, vi } from 'vitest';

import { createRuntimeApp } from '../../src/server/app';
import { passwordConfig } from '../auth/support/config';

it('starts no more Git for a GET whose client left, and answers the next one in full', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'specflow-client-left-')));
  const git = (...args: string[]) => execFileSync('git', args, { cwd: root, windowsHide: true });
  git('init', '-q');
  git('config', 'user.name', 'Test');
  git('config', 'user.email', 'test@example.invalid');
  await mkdir(join(root, '.nevo'));
  await writeFile(join(root, '.gitignore'), '.nevo/local/\n');
  await writeFile(join(root, '.nevo/config.yaml'), 'runtime: {}\ngit:\n  enabled: true\n');
  git('add', '.');
  git('commit', '-qm', 'initial');
  const engine = await bootstrapProjectHome(root);
  const config = passwordConfig();
  const app = await createRuntimeApp(
    { ...config, authentication: { ...config.authentication, mode: 'none' } },
    { specs: { engine } },
  );
  /** All Git of the Runtime, and the part that runs for a client. */
  let all = 0;
  let started = 0;
  let onStart: () => void = () => undefined;
  const listener = () => {
    all += 1;
    if (currentClientRead()) {
      started += 1;
      onStart();
    }
  };

  subscribe('nevo.specflow.engine.git-process', listener);
  try {
    await app.listen({ host: '127.0.0.1', port: 0 });
    const { port } = app.server.address() as AddressInfo;
    const url = `http://127.0.0.1:${String(port)}/api/specs/create-options`;
    const answered = async () => {
      started = 0;
      expect((await fetch(url)).status).toBe(200);

      return started;
    };

    // The Runtime looks once for what an interrupted branch update left behind.
    await vi.waitUntil(() => all > 0 && runningGitProcesses() === 0, { timeout: 30_000 });
    const whole = await answered();
    expect(whole).toBeGreaterThan(5);

    started = 0;
    const closed = new Promise<void>((resolve) => {
      app.server.once('request', (_request, response) => response.once('close', resolve));
    });
    const leaving = get(url).on('error', () => undefined);
    onStart = () => void leaving.destroy();
    await closed;
    onStart = () => undefined;
    const untilLeft = started;
    const allUntilLeft = all;
    await sleep(300);
    // Also none outside the request, which nobody would wait for.
    expect(all).toBe(allUntilLeft);
    expect(untilLeft).toBeLessThan(whole);

    expect(await answered()).toBe(whole);
    // The start of the Runtime can still hold one; a lock that was left behind stays.
    for (const lock of ['.nevo/local/state/engine/control.lock', '.git/index.lock']) {
      await vi.waitUntil(() => !existsSync(join(root, lock)), { timeout: 10_000 });
    }
  } finally {
    unsubscribe('nevo.specflow.engine.git-process', listener);
    await app.close();
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
}, 60_000);
