import { retryOnGitLockContention } from '../git/ref-locks';
import { pushesOutsideRemote, readProjectRemote } from './branches';
import { remoteFailureOf } from './failure';
import type { RemoteFetchResult, RemotePort } from './port';
import { runRemoteGit } from './process';
import { pushCommit } from './push';

const FETCH_TIMEOUT_MS = 60_000;

/**
 * Only `refs/remotes/<remote>/*` moves: the refspec is given here and `--refmap=` switches the
 * configured one off (a mirror's would overwrite local branches).
 */
export const fetchArguments = (remote: string): readonly string[] =>
  fetchOf(remote, `+refs/heads/*:refs/remotes/${remote}/*`, ['--prune']);

function fetchOf(
  remote: string,
  refspec: string,
  options: readonly string[] = [],
): readonly string[] {
  return [
    'fetch',
    '--quiet',
    ...options,
    '--no-tags',
    '--no-recurse-submodules',
    '--no-write-fetch-head',
    '--no-auto-maintenance',
    '--refmap=',
    remote,
    refspec,
  ];
}

const resultOf = (result: Awaited<ReturnType<typeof runRemoteGit>>): RemoteFetchResult =>
  result.exitCode === 0 ? { ok: true } : { ok: false, failure: remoteFailureOf(result) };

export function createGitRemotePort(): RemotePort {
  return {
    describe: readProjectRemote,
    pushesElsewhere: (root, remote) => pushesOutsideRemote(root, remote.name),
    async fetch(root, remote, timeoutMs = FETCH_TIMEOUT_MS) {
      return resultOf(
        await retryOnGitLockContention(() =>
          runRemoteGit(root, fetchArguments(remote.name), timeoutMs),
        ),
      );
    },
    async fetchObjects(root, remote, ref, timeoutMs) {
      // Without a target in the refspec nothing here points at what it brings.
      return resultOf(await runRemoteGit(root, fetchOf(remote.name, ref), timeoutMs));
    },
    push: pushCommit,
  };
}
