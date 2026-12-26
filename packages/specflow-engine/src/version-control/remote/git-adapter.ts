import { executeGit } from '../../git/process';
import { retryOnGitLockContention } from '../git/ref-locks';
import { projectRemoteName } from './branches';
import { remoteFailureOf } from './failure';
import type { RemotePort } from './port';
import { runRemoteGit } from './process';
import { hostOfRemoteUrl } from './remote-choice';

const FETCH_TIMEOUT_MS = 60_000;

/**
 * Only `refs/remotes/<remote>/*` moves: the refspec is given here and `--refmap=` switches the
 * configured one off (a mirror's would overwrite local branches).
 */
export function fetchArguments(remote: string): readonly string[] {
  return [
    'fetch',
    '--quiet',
    '--prune',
    '--no-tags',
    '--no-recurse-submodules',
    '--no-write-fetch-head',
    '--no-auto-maintenance',
    '--refmap=',
    remote,
    `+refs/heads/*:refs/remotes/${remote}/*`,
  ];
}

export function createGitRemotePort(): RemotePort {
  return {
    async describe(root, integration) {
      const name = await projectRemoteName(root, integration);
      if (name === undefined) {
        return undefined;
      }

      const url = await executeGit(root, ['remote', 'get-url', name]);
      const host = url.exitCode === 0 ? hostOfRemoteUrl(url.stdout.trim()) : undefined;

      return { name, ...(host !== undefined ? { host } : {}) };
    },
    async fetch(root, remote) {
      const result = await retryOnGitLockContention(() =>
        runRemoteGit(root, fetchArguments(remote.name), FETCH_TIMEOUT_MS),
      );

      return result.exitCode === 0 ? { ok: true } : { ok: false, failure: remoteFailureOf(result) };
    },
  };
}
