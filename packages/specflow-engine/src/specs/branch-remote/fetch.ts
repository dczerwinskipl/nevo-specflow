import { setTimeout as delay } from 'node:timers/promises';

import type { SpecFlowEngine } from '../../application';
import { runSharedWork } from '../../git/client-read';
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

/** The project's Git policy; refused with Git off. */
export async function enabledGitPolicy(engine: SpecFlowEngine): Promise<GitWorktreePolicy> {
  const { policy } = await readProjectGitPolicy(engine.context);
  if (!policy.enabled) {
    throw branchUpdateError('BRANCH_UPDATE_GIT_OFF', 'Git is off for this project.');
  }

  return policy;
}

/** The remote of the project: one for every Specification, chosen by its integration branch. */
export function projectRemote(
  engine: SpecFlowEngine,
  policy: GitWorktreePolicy,
  options?: { readonly coalesce?: boolean },
): Promise<GitRemote | undefined> {
  return openVersionControl(engine).remote.describe(
    engine.context.project.homeRoot,
    policy.integrationTargetBranch,
    options,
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

export interface RemoteFetchOptions {
  /** A more recent attempt, failed or not, answers instead of a new fetch. */
  readonly ifOlderThanSeconds?: number;
  /** For a caller that must not wait long: a fetch still running then answers as the last one did. */
  readonly timeoutMs?: number;
  /** Start a fetch of its own: a running one may have read the remote before this call. */
  readonly fresh?: boolean;
}

/**
 * Fetches the branches of the project's remote and records the outcome. A failure is a part of the
 * answer, not an error: what was fetched before stays readable. Callers of one process share a fetch
 * that is already running.
 */
export async function fetchProjectRemote(
  engine: SpecFlowEngine,
  options: RemoteFetchOptions = {},
): Promise<RepositoryRemoteState> {
  const remote = await projectRemote(engine, await enabledGitPolicy(engine));
  if (remote === undefined) {
    return { remote: null };
  }

  const last = await readRemoteFetchRecord(engine.context, remote.name);
  if (attemptedWithin(last, options.ifOlderThanSeconds, Date.now())) {
    return remoteStateOf(remote, last);
  }

  const repository = engine.context.project.gitCommonDir;
  // Two fetches at once would compete for the same refs. One that starts meanwhile is waited for too:
  // it may have a shorter limit.
  while (options.fresh && running.has(repository)) {
    await running.get(repository)?.catch(() => undefined);
  }

  const joined = running.get(repository);
  if (joined !== undefined) {
    return options.timeoutMs === undefined
      ? joined
      : Promise.race([
          joined,
          delay(options.timeoutMs, remoteStateOf(remote, last), { ref: false }),
        ]);
  }

  const started = runSharedWork(() =>
    fetchAndRecord(engine, remote, last, options.timeoutMs),
  ).finally(() => running.delete(repository));
  running.set(repository, started);

  return started;
}

async function fetchAndRecord(
  engine: SpecFlowEngine,
  remote: GitRemote,
  last: RemoteFetchRecord | undefined,
  timeoutMs: number | undefined,
): Promise<RepositoryRemoteState> {
  const result = await openVersionControl(engine).remote.fetch(
    engine.context.project.homeRoot,
    remote,
    timeoutMs,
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
