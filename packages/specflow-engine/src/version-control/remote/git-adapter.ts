import { GitCapabilityError } from '../../git/errors';
import { executeGit } from '../../git/process';
import { retryOnGitLockContention } from '../git/ref-locks';
import { remoteFailureOf } from './failure';
import type { RemotePort } from './port';
import { runRemoteGit } from './process';
import { chooseRemote, hostOfRemoteUrl } from './remote-choice';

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
      const listed = await executeGit(root, ['remote']);
      if (listed.exitCode !== 0) {
        throw new GitCapabilityError('GIT_OPERATION_FAILED', 'Unable to list Git remotes.');
      }

      const tracked =
        integration === undefined
          ? undefined
          : (
              await executeGit(root, ['config', '--get', `branch.${integration}.remote`])
            ).stdout.trim();
      const name = chooseRemote(
        listed.stdout.split(/\r?\n/u).map((line) => line.trim()),
        tracked,
      );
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
