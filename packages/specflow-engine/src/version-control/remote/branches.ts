import { GitCapabilityError } from '../../git/errors';
import { executeGit } from '../../git/process';
import { refCommit } from '../git/ref-commit';
import { remoteBranchRef } from '../git/refs';
import type { GitRemote } from './port';
import {
  chooseRemote,
  hostOfRemoteUrl,
  pushesElsewhere,
  remoteRepositoryOf,
  remoteUrlsOf,
  type RemoteRepository,
} from './remote-choice';

/** A branch of the project's remote as the last fetch left it. */
export interface RemoteBranch {
  readonly remote: string;
  /** `refs/remotes/<remote>/<branch>`. */
  readonly ref: string;
  readonly commit: string;
}

/**
 * The project's remote for the repository at `root`: the one the project's integration branch
 * tracks, else `origin`, else the only one.
 */
export async function readProjectRemote(
  root: string,
  integration: string | undefined,
  options?: { readonly coalesce?: boolean },
): Promise<GitRemote | undefined> {
  const remote = await projectRemoteUrl(root, integration, options);
  if (remote === undefined) {
    return undefined;
  }

  const host = hostOfRemoteUrl(remote.url);

  return { name: remote.name, ...(host !== undefined ? { host } : {}) };
}

/**
 * The repository {@link readProjectRemote} points at (absent also for a local path), and the commit
 * of the integration branch there as the last fetch left it.
 */
export async function readProjectRemoteRepository(
  root: string,
  integration: string | undefined,
): Promise<{ readonly repository?: RemoteRepository; readonly integrationCommit?: string }> {
  const remote = await projectRemoteUrl(root, integration);
  const repository = remote && remoteRepositoryOf(remote.url);
  if (repository === undefined) {
    return {};
  }

  const integrationCommit =
    integration === undefined
      ? undefined
      : await refCommit(root, remoteBranchRef(remote!.name, integration));

  return { repository, ...(integrationCommit !== undefined ? { integrationCommit } : {}) };
}

/** Internal: the URL may hold credentials, so it never leaves this module. */
async function projectRemoteUrl(
  root: string,
  integration: string | undefined,
  options?: { readonly coalesce?: boolean },
): Promise<{ readonly name: string; readonly url: string } | undefined> {
  const [listed, tracked] = await Promise.all([
    listRemotes(root, options),
    integration === undefined
      ? undefined
      : executeGit(root, ['config', '--get', `branch.${integration}.remote`], {
          ...(options?.coalesce ? { coalesce: true } : {}),
        }),
  ]);
  const urls = remoteUrlsOf(listed);
  const name = chooseRemote([...urls.keys()], tracked?.stdout.trim());

  return name === undefined ? undefined : { name, url: urls.get(name)! };
}

/** {@link pushesElsewhere} for the configuration Git uses at `root`. */
export async function pushesOutsideRemote(root: string, remote: string): Promise<boolean> {
  return pushesElsewhere(await listRemotes(root), remote);
}

async function listRemotes(
  root: string,
  options?: { readonly coalesce?: boolean },
): Promise<string> {
  const listed = await executeGit(root, ['remote', '-v'], {
    ...(options?.coalesce ? { coalesce: true } : {}),
  });
  if (listed.exitCode !== 0) {
    throw new GitCapabilityError('GIT_OPERATION_FAILED', 'Unable to list Git remotes.');
  }

  return listed.stdout;
}

/** The branch checked out at `root` on the project's remote, as {@link findRemoteBranch}. */
export async function findUpstreamBranch(
  root: string,
  integration: string | undefined,
): Promise<RemoteBranch | undefined> {
  const head = await executeGit(root, ['symbolic-ref', '--quiet', '--short', 'HEAD']);

  return head.exitCode === 0 ? findRemoteBranch(root, head.stdout.trim(), integration) : undefined;
}

/**
 * `branch` on the project's remote, or `undefined` without a remote or without this branch on it.
 * Reads refs only: it never fetches.
 */
export async function findRemoteBranch(
  root: string,
  branch: string,
  integration: string | undefined,
): Promise<RemoteBranch | undefined> {
  const remote = (await readProjectRemote(root, integration))?.name;
  if (remote === undefined) {
    return undefined;
  }

  const ref = remoteBranchRef(remote, branch);
  const commit = await refCommit(root, ref);

  return commit !== undefined ? { remote, ref, commit } : undefined;
}
