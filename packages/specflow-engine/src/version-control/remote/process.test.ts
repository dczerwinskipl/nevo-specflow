import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { spawnLocalGit, terminateGitProcessTree } from '../../git/process-shared';
import { ProjectHomeError } from '../../project/home/error';
import { runRemoteGit } from './process';
import { readSshEnvironment } from './ssh';

vi.mock('../../git/process-shared', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../git/process-shared')>()),
  spawnLocalGit: vi.fn(),
  terminateGitProcessTree: vi.fn(),
}));

vi.mock('./ssh', () => ({ readSshEnvironment: vi.fn() }));

function fakeGit() {
  const child = Object.assign(new EventEmitter(), {
    stdout: new PassThrough(),
    stderr: new PassThrough(),
  });
  vi.mocked(spawnLocalGit).mockReturnValue(child as unknown as ReturnType<typeof spawnLocalGit>);

  return child;
}

/** The process starts once the SSH command is known. */
const started = () => vi.waitFor(() => expect(spawnLocalGit).toHaveBeenCalled());

beforeEach(() => {
  vi.mocked(spawnLocalGit).mockReset();
  vi.mocked(readSshEnvironment).mockResolvedValue({ GIT_SSH_COMMAND: 'ssh -o BatchMode=yes' });
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
  vi.mocked(terminateGitProcessTree).mockReset();
});

describe('runRemoteGit', () => {
  it('tells a replaced repository apart from a Git that could not start', async () => {
    const replaced = new ProjectHomeError('PROJECT_HOME_MISMATCH', 'Restart SpecFlow.');
    vi.mocked(readSshEnvironment).mockRejectedValueOnce(replaced);
    await expect(runRemoteGit('/repo', ['fetch'], 1000)).rejects.toBe(replaced);

    vi.mocked(readSshEnvironment).mockRejectedValueOnce(new Error('x'));
    expect(await runRemoteGit('/repo', ['fetch'], 1000)).toMatchObject({ exitCode: -1 });
    expect(spawnLocalGit).not.toHaveBeenCalled();
  });

  it('switches every prompt off and gives Git no stdin', async () => {
    const child = fakeGit();
    const result = runRemoteGit('/repo', ['fetch'], 1000);
    await started();
    child.emit('close', 0);

    expect(await result).toEqual({ exitCode: 0, stdout: '', stderr: '', timedOut: false });
    expect(spawnLocalGit).toHaveBeenLastCalledWith('/repo', ['fetch'], {
      env: {
        GIT_TERMINAL_PROMPT: '0',
        GIT_ASKPASS: '',
        GCM_INTERACTIVE: 'never',
        SSH_ASKPASS_REQUIRE: 'never',
        GIT_SSH_COMMAND: 'ssh -o BatchMode=yes',
        LC_ALL: 'C',
      },
    });
  });

  it('ends the process tree at the timeout and answers even when it does not end', async () => {
    fakeGit();
    const result = runRemoteGit('/repo', ['fetch'], 60_000);
    await vi.advanceTimersByTimeAsync(63_000);

    expect(await result).toMatchObject({
      exitCode: -1,
      timedOut: true,
      stderr: expect.stringContaining('did not finish within 60 seconds') as string,
    });
    expect(vi.mocked(terminateGitProcessTree).mock.calls.map((call) => call[1])).toEqual([
      'SIGTERM',
      'SIGKILL',
    ]);
  });

  it('answers when Git cannot be started', async () => {
    const child = fakeGit();
    const result = runRemoteGit('/repo', ['fetch'], 1000);
    await started();
    child.emit('error', new Error('ENOENT'));

    expect(await result).toMatchObject({ exitCode: -1, stderr: 'Git could not be started.' });
  });
});
