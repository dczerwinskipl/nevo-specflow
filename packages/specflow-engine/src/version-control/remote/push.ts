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

/** Git's own words for a connection that broke. Over HTTPS the exit code is 1, as for a refusal. */
const HUNG_UP = 'the remote end hung up unexpectedly';

/**
 * What a push did. A refused push exits with 1: with a `!` line for the ref when the remote answered,
 * without one when the `pre-push` hook failed. `failed` covers every case in which the commit may
 * have arrived.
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
    if (result.stderr.includes(HUNG_UP)) {
      return { kind: 'failed', failure: remoteFailureOf(result) };
    }

    return {
      kind: 'refused',
      by: 'pre-push-hook',
      detail: remoteDetailOf(`${result.stdout.trimEnd()}\n${printed}`),
    };
  }

  const summary = line.split('\t')[2] ?? '';

  if (summary.startsWith('[rejected]')) {
    return { kind: 'non-fast-forward' };
  }

  const stderr = `${printed}\n${summary}`;

  return summary.startsWith('[remote rejected]')
    ? { kind: 'refused', by: 'remote', detail: remoteDetailOf(stderr) }
    : { kind: 'failed', failure: remoteFailureOf({ ...result, stderr }) };
}

/** {@link RemotePort.push}. */
export async function pushCommit(
  root: string,
  remote: GitRemote,
  input: RemotePushInput,
): Promise<RemotePushResult> {
  const args = pushArguments(remote.name, input);

  return pushResultOf(await runRemoteGit(root, args, PUSH_TIMEOUT_MS, { hooks: 'run' }), input);
}
