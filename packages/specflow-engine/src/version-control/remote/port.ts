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

export interface RemotePushInput {
  /** The full id of the commit to send: never a name that can move. */
  readonly commit: string;
  /** The branch on the remote; the local one has the same name. */
  readonly branch: string;
}

/** What Git said of a push. After `failed` the remote may have the commit: fetch to know. */
export type RemotePushResult =
  | { readonly kind: 'pushed' }
  /** The remote's branch has commits this one does not. Nothing changed there. */
  | { readonly kind: 'non-fast-forward' }
  /** The user's own `pre-push` hook stopped it, or the remote did (a rule or a hook there). */
  | {
      readonly kind: 'refused';
      readonly by: 'pre-push-hook' | 'remote';
      /** What the hook or the remote printed, bounded like {@link RemoteFailure.detail}. */
      readonly detail: string;
    }
  | { readonly kind: 'failed'; readonly failure: RemoteFailure };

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
  describe(
    root: string,
    integration?: string,
    options?: { readonly coalesce?: boolean },
  ): Promise<GitRemote | undefined>;
  /** Whether a push from `root` would reach another repository than `remote` is fetched from. */
  pushesElsewhere(root: string, remote: GitRemote): Promise<boolean>;
  /**
   * Brings `refs/remotes/<remote>/*` up to date with the branches of the remote and removes the ones
   * it no longer has. Changes no local branch, tag or file, whatever refspec is configured. It ends
   * after `timeoutMs`, a minute by default.
   */
  fetch(root: string, remote: GitRemote, timeoutMs?: number): Promise<RemoteFetchResult>;
  /**
   * Brings the commits of one ref of the remote, `refs/pull/82/head`, that no branch there may have.
   * It writes no ref here.
   */
  fetchObjects(
    root: string,
    remote: GitRemote,
    ref: string,
    timeoutMs: number,
  ): Promise<RemoteFetchResult>;
  /**
   * Sends one commit to the branch of the same name on `remote`. It never forces: the remote's
   * branch only moves forward. The user's `pre-push` hook runs.
   */
  push(root: string, remote: GitRemote, input: RemotePushInput): Promise<RemotePushResult>;
}
