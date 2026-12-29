import { beforeEach, describe, expect, it, vi } from 'vitest';

import { ClientRead, currentClientRead, runClientRead } from './client-read';
import { GitCapabilityError } from './errors';

const executeGit = vi.hoisted(() => vi.fn());
const identity = vi.hoisted(() => ({ value: 'git-a' }));
vi.mock('./process', () => ({ executeGit }));
vi.mock('./process-shared', () => ({ gitExecutableIdentity: () => identity.value }));

const { supportsAttrSource } = await import('./attr-source');

const result = (exitCode: number) => ({ exitCode, stdout: '', stderr: '' });

describe('supportsAttrSource', () => {
  beforeEach(() => {
    executeGit.mockReset();
  });

  it('probes once per Git executable, and an older Git (unknown option) is unsupported', async () => {
    identity.value = 'git-new';
    executeGit.mockResolvedValue(result(0));
    expect(await supportsAttrSource('/repo')).toBe(true);
    expect(await supportsAttrSource('/other')).toBe(true);
    expect(executeGit).toHaveBeenCalledTimes(1);
    expect(executeGit).toHaveBeenCalledWith('/repo', ['--attr-source=HEAD', 'version']);

    identity.value = 'git-old';
    executeGit.mockResolvedValue(result(129));
    expect(await supportsAttrSource('/repo')).toBe(false);
    expect(await supportsAttrSource('/repo')).toBe(false);
    expect(executeGit).toHaveBeenCalledTimes(2);
  });

  it('does not keep a probe that could not run', async () => {
    identity.value = 'git-missing';
    executeGit.mockRejectedValueOnce(new GitCapabilityError('GIT_UNAVAILABLE', 'no git'));
    await expect(supportsAttrSource('/repo')).rejects.toMatchObject({ code: 'GIT_UNAVAILABLE' });

    executeGit.mockResolvedValue(result(0));
    expect(await supportsAttrSource('/repo')).toBe(true);
    expect(executeGit).toHaveBeenCalledTimes(2);
  });

  it('answers everybody although the client that started the probe left', async () => {
    identity.value = 'git-shared';
    executeGit.mockImplementation(async () => {
      await Promise.resolve();
      currentClientRead()?.throwIfLeft();

      return result(0);
    });
    const read = new ClientRead();
    const first = runClientRead(read, () => supportsAttrSource('/repo'));
    const second = supportsAttrSource('/repo');
    read.leave();

    expect(await Promise.all([first, second])).toEqual([true, true]);
    expect(executeGit).toHaveBeenCalledTimes(1);
  });
});
