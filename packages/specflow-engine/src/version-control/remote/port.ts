/** The project's Git remote. Never its URL: a URL may hold credentials. */
export interface GitRemote {
  readonly name: string;
  /** Absent for a remote that is a local path. */
  readonly host?: string;
}

export interface RemoteFailure {
  readonly kind: 'unreachable' | 'auth' | 'timeout' | 'other';
  /** The end of what Git printed, bounded, without the credentials of a URL. */
  readonly detail: string;
}

export type RemoteFetchResult =
  { readonly ok: true } | { readonly ok: false; readonly failure: RemoteFailure };

/**
 * Git over the network (ADR 0044). It never asks for credentials: Git's own helpers and the SSH
 * agent supply them, or the operation fails with `auth`. An operation can take a minute, so it MUST
 * NOT run under the Project Home control lock.
 */
export interface RemotePort {
  /**
   * The remote of the repository at `root`: the one the local branch `integration` tracks, else
   * `origin`, else the only one. `undefined` when none of these names a remote.
   */
  describe(root: string, integration?: string): Promise<GitRemote | undefined>;
  /**
   * Brings `refs/remotes/<remote>/*` up to date with the branches of the remote and removes the ones
   * it no longer has. Changes no local branch, tag or file, whatever refspec is configured. It ends
   * after `timeoutMs`, a minute by default.
   */
  fetch(root: string, remote: GitRemote, timeoutMs?: number): Promise<RemoteFetchResult>;
}
