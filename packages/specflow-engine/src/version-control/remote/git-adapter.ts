import { retryOnGitLockContention } from '../git/ref-locks';
import { pushesOutsideRemote, readProjectRemote } from './branches';
import { remoteFailureOf } from './failure';
import type { RemotePort } from './port';
import { runRemoteGit } from './process';
import { pushCommit } from './push';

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
    describe: readProjectRemote,
    pushesElsewhere: (root, remote) => pushesOutsideRemote(root, remote.name),
    async fetch(root, remote, timeoutMs = FETCH_TIMEOUT_MS) {
      const result = await retryOnGitLockContention(() =>
        runRemoteGit(root, fetchArguments(remote.name), timeoutMs),
      );

      return result.exitCode === 0 ? { ok: true } : { ok: false, failure: remoteFailureOf(result) };
    },
    push: pushCommit,
  };
}
