import { realpath } from 'node:fs/promises';

import { expect, it, vi } from 'vitest';

import { GitCapabilityError } from '../../git/errors';
import { resolveProjectHome, type ResolvedProjectHome } from '../home/home';
import { verifyWorkspaceMembership } from './membership';
import { WorkspaceRegistryError } from './registry/types';
import { unusableCheckout } from './unusable';

vi.mock('../home/home', async (original) => ({
  ...(await original<typeof import('../home/home')>()),
  resolveProjectHome: vi.fn(),
}));

it('tells a checkout Git refuses from a Git that does not answer', async () => {
  const root = await realpath(process.cwd());
  const context = { project: { homeRoot: root } } as ResolvedProjectHome;
  const refusal = async (error: Error) => {
    vi.mocked(resolveProjectHome).mockRejectedValueOnce(error);

    return verifyWorkspaceMembership(context, root).catch((thrown: unknown) => thrown);
  };

  const noAnswer = new GitCapabilityError('GIT_UNAVAILABLE', 'Git command timed out.', 'timeout');
  expect(await refusal(noAnswer)).toBe(noAnswer);
  expect(await refusal(new Error('not a Git repository'))).toMatchObject({
    code: 'REGISTRY_WORKSPACE_MISMATCH',
  });
});

it('takes a failure for one checkout only when it is about that checkout', () => {
  const system = (code: string) => Object.assign(new Error(code), { code });

  expect(
    [
      new WorkspaceRegistryError('REGISTRY_WORKSPACE_MISMATCH', ''),
      system('EACCES'),
      system('ENOENT'),
      system('ENOTDIR'),
      system('EMFILE'),
      new WorkspaceRegistryError('REGISTRY_CORRUPT', ''),
      new GitCapabilityError('GIT_UNAVAILABLE', ''),
      undefined,
    ].map(unusableCheckout),
  ).toEqual([
    'mismatch',
    'unreadable',
    'mismatch',
    'mismatch',
    undefined,
    undefined,
    undefined,
    undefined,
  ]);
});
