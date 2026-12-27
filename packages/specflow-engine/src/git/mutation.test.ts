import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';

import { afterEach, expect, it, vi } from 'vitest';

import { executeGitMutation } from './mutation';

const { spawnGit, terminate } = vi.hoisted(() => ({ spawnGit: vi.fn(), terminate: vi.fn() }));
vi.mock('./process-shared', async (original) => ({
  ...(await original<Record<string, unknown>>()),
  spawnLocalGit: spawnGit,
  terminateGitProcessTree: terminate,
}));

function runningGit(): EventEmitter {
  const running = Object.assign(new EventEmitter(), {
    stdout: new PassThrough(),
    stderr: new PassThrough(),
  });
  spawnGit.mockReturnValue(running);

  return running;
}

const signalRefused = Object.assign(new Error('kill EPERM'), { code: 'EPERM' });

afterEach(() => {
  terminate.mockReset();
});

it('does not take a signal that could not be sent for a Git that never started', async () => {
  const running = runningGit();
  terminate.mockImplementation(() => running.emit('error', signalRefused));

  await expect(
    executeGitMutation('.', ['update-ref'], { timeoutMs: 5, terminationGraceMs: 20 }),
  ).rejects.toMatchObject({ code: 'GIT_OPERATION_UNCERTAIN', reason: 'not-terminated' });
});

it('says that a Git which could not be started did not run', async () => {
  const running = runningGit();
  const result = executeGitMutation('.', ['update-ref']);
  running.emit('error', signalRefused);

  await expect(result).rejects.toMatchObject({ reason: 'spawn-failed' });
});
