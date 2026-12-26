import { GitCapabilityError } from '../../git/errors';
import { remoteDetailOf, remoteFailureOf } from './failure';
import type { GitRemote, RemotePushInput, RemotePushResult } from './port';
import { runRemoteGit, type RemoteGitResult } from './process';

/** Long enough for Git LFS, which uploads its files in the `pre-push` hook. */
const PUSH_TIMEOUT_MS = 5 * 60_000;
const COMMIT_ID = /^[a-f0-9]{40}(?:[a-f0-9]{24})?$/u;

/**
 * No force in any form: no option, no `+`, and a `mirror` remote, for which Git forces every push,
 * is switched to an ordinary one. A commit id is required: an empty source would delete the branch.
 */
export function pushArguments(remote: string, input: RemotePushInput): readonly string[] {
  if (!COMMIT_ID.test(input.commit)) {
    throw new GitCapabilityError('GIT_OPERATION_FAILED', 'A push needs a full commit id.');
  }

  return [
    '-c',
    `remote.${remote}.mirror=false`,
    'push',
    '--porcelain',
    '--no-follow-tags',
    '--recurse-submodules=no',
    remote,
    refspecOf(input),
  ];
}

const refspecOf = ({ commit, branch }: RemotePushInput): string => `${commit}:refs/heads/${branch}`;

/**
 * What a push did. Git exits with 128 when the connection fails, and with 1 when the push was
 * refused: with a `!` line for the ref by the remote, without one by the `pre-push` hook.
 */
export function pushResultOf(result: RemoteGitResult, input: RemotePushInput): RemotePushResult {
  if (result.exitCode === 0) {
    return { kind: 'pushed' };
  }

  if (result.exitCode !== 1 || result.timedOut) {
    return { kind: 'failed', failure: remoteFailureOf(result) };
  }

  // Git's own last line repeats that the push failed.
  const printed = result.stderr.replace(/^error: failed to push some refs to .*$/gmu, '').trim();
  const line = result.stdout
    .split(/\r?\n/u)
    .find((entry) => entry.startsWith(`!\t${refspecOf(input)}\t`));
  if (line === undefined) {
    return {
      kind: 'refused',
      by: 'pre-push-hook',
      detail: remoteDetailOf(`${result.stdout.trimEnd()}\n${printed}`),
    };
  }

  const summary = line.split('\t')[2] ?? '';

  return summary.startsWith('[rejected]')
    ? { kind: 'non-fast-forward' }
    : { kind: 'refused', by: 'remote', detail: remoteDetailOf(`${printed}\n${summary}`) };
}

/** {@link RemotePort.push}. */
export async function pushCommit(
  root: string,
  remote: GitRemote,
  input: RemotePushInput,
): Promise<RemotePushResult> {
  const args = pushArguments(remote.name, input);

  return pushResultOf(await runRemoteGit(root, args, PUSH_TIMEOUT_MS), input);
}
