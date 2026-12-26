import type { SpecFlowEngine } from '../../application';
import { openVersionControl } from '../../version-control';
import type { GitRemote, RemoteFailure } from '../../version-control/remote/port';
import { readProjectGitPolicy } from '../../version-control/worktrees/config';
import type { GitWorktreePolicy } from '../../version-control/worktrees/policy';
import { branchUpdateError } from '../branch-update';
import { readRemoteFetchRecord, writeRemoteFetchRecord, type RemoteFetchRecord } from './store';

/** What the last fetch says about the state shown for the remote. */
export interface RemoteFetchView {
  /** When a fetch last succeeded. */
  readonly at?: string;
  /** Why the last attempt failed. */
  readonly failure?: RemoteFailure;
}

/** The project's remote with its last fetch (`fetch` absent: never fetched), or `null`: none. */
export type RepositoryRemoteState =
  { readonly remote: null } | { readonly remote: GitRemote; readonly fetch?: RemoteFetchView };

/** The remote of the project: one for every Specification, chosen by its integration branch. */
export function projectRemote(
  engine: SpecFlowEngine,
  policy: GitWorktreePolicy,
): Promise<GitRemote | undefined> {
  return openVersionControl(engine).remote.describe(
    engine.context.project.homeRoot,
    policy.integrationTargetBranch,
  );
}

export function remoteStateOf(
  remote: GitRemote,
  record: RemoteFetchRecord | undefined,
): Exclude<RepositoryRemoteState, { readonly remote: null }> {
  return {
    remote,
    ...(record !== undefined
      ? {
          fetch: {
            ...(record.fetchedAt !== undefined ? { at: record.fetchedAt } : {}),
            ...(record.failure !== undefined ? { failure: record.failure } : {}),
          },
        }
      : {}),
  };
}

/**
 * Whether the last attempt is recent enough to skip a new one. A failed attempt counts too: opening
 * a screen offline does not wait for the network again and again.
 */
export function attemptedWithin(
  record: RemoteFetchRecord | undefined,
  seconds: number | undefined,
  now: number,
): boolean {
  if (record === undefined || seconds === undefined) {
    return false;
  }

  const age = now - Date.parse(record.attemptedAt);

  return age >= 0 && age < seconds * 1000;
}

/** The running fetch of each repository, by its Git common directory. */
const running = new Map<string, Promise<RepositoryRemoteState>>();

/**
 * Fetches the branches of the project's remote and records the outcome. A failure is a part of the
 * answer, not an error: what was fetched before stays readable. Callers of one process share a fetch
 * that is already running. With `ifOlderThanSeconds` a more recent attempt answers instead.
 */
export async function fetchProjectRemote(
  engine: SpecFlowEngine,
  options: { readonly ifOlderThanSeconds?: number } = {},
): Promise<RepositoryRemoteState> {
  const { policy } = await readProjectGitPolicy(engine.context);
  if (!policy.enabled) {
    throw branchUpdateError(
      'BRANCH_UPDATE_GIT_OFF',
      'Git is off for this project: there is nothing to fetch. Turn Git on to use it.',
    );
  }

  const remote = await projectRemote(engine, policy);
  if (remote === undefined) {
    return { remote: null };
  }

  const last = await readRemoteFetchRecord(engine.context, remote.name);
  if (attemptedWithin(last, options.ifOlderThanSeconds, Date.now())) {
    return remoteStateOf(remote, last);
  }

  const repository = engine.context.project.gitCommonDir;
  let fetching = running.get(repository);
  if (fetching === undefined) {
    fetching = fetchAndRecord(engine, remote, last).finally(() => running.delete(repository));
    running.set(repository, fetching);
  }

  return fetching;
}

async function fetchAndRecord(
  engine: SpecFlowEngine,
  remote: GitRemote,
  last: RemoteFetchRecord | undefined,
): Promise<RepositoryRemoteState> {
  const result = await openVersionControl(engine).remote.fetch(
    engine.context.project.homeRoot,
    remote,
  );
  const now = new Date().toISOString();
  const record: RemoteFetchRecord = result.ok
    ? { remote: remote.name, attemptedAt: now, fetchedAt: now }
    : {
        remote: remote.name,
        attemptedAt: now,
        ...(last?.fetchedAt !== undefined ? { fetchedAt: last.fetchedAt } : {}),
        failure: result.failure,
      };
  await writeRemoteFetchRecord(engine.context, record);

  return remoteStateOf(remote, record);
}
