import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { GitCapabilityError } from '../../git/errors';
import { remoteDetailOf, remoteFailureOf } from './failure';
import type { GitRemote, RemotePushInput, RemotePushResult } from './port';
import { runRemoteGit, type RemoteGitResult } from './process';
import { prePushHookOf, type PrePushHook } from './push-trace';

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

/** What a push did, from Git's `--porcelain` line for the ref and what happened to the hook. */
export function pushResultOf(
  result: RemoteGitResult,
  hook: PrePushHook,
  input: RemotePushInput,
): RemotePushResult {
  if (result.exitCode === 0) {
    return { kind: 'pushed' };
  }

  if (result.timedOut) {
    const inHook = hook === 'running' || hook === 'failed';

    return { kind: 'failed', failure: remoteFailureOf(result), ...(inHook ? { inHook } : {}) };
  }

  // Git's own last line repeats that the push failed.
  const printed = result.stderr.replace(/^error: failed to push some refs to .*$/gmu, '').trim();
  if (hook === 'failed') {
    return {
      kind: 'refused',
      by: 'pre-push-hook',
      detail: remoteDetailOf(`${result.stdout.trimEnd()}\n${printed}`),
    };
  }

  const line = result.stdout
    .split(/\r?\n/u)
    .find((entry) => entry.startsWith(`!\t${refspecOf(input)}\t`));
  const summary = line?.split('\t')[2] ?? '';
  if (summary.startsWith('[rejected]')) {
    return { kind: 'non-fast-forward' };
  }

  if (summary.startsWith('[remote rejected]')) {
    return { kind: 'refused', by: 'remote', detail: remoteDetailOf(`${printed}\n${summary}`) };
  }

  return { kind: 'failed', failure: remoteFailureOf(result) };
}

/** {@link RemotePort.push}. */
export async function pushCommit(
  root: string,
  remote: GitRemote,
  input: RemotePushInput,
): Promise<RemotePushResult> {
  const args = pushArguments(remote.name, input);
  const directory = await mkdtemp(join(tmpdir(), 'nevo-push-'));
  const trace = join(directory, 'trace.json');
  try {
    const result = await runRemoteGit(root, args, PUSH_TIMEOUT_MS, { GIT_TRACE2_EVENT: trace });

    return pushResultOf(result, await prePushHookOf(trace), input);
  } finally {
    // A process the push left behind can still hold the file on Windows.
    await rm(directory, { recursive: true, force: true }).catch(() => undefined);
  }
}
