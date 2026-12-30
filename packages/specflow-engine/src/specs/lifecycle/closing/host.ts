/**
 * What a Close through a change request needs of the project's Git host. The Engine decides what
 * happens; the host process, which has the sign-in and the network, implements this.
 */
import type { MergedChange } from '../../branch-update/merged-change';

export interface ClosingPort {
  /** The project's host as it is configured now. */
  host(): Promise<ClosingHost>;
  /** Whether `person`, who started the closing of `specId`, may still close it. */
  mayClose(person: string, specId: string): Promise<boolean>;
}

export interface ClosingHost {
  /**
   * What the host can do for SpecFlow; a closing never asks which provider it is. Without
   * `changeRequests` nothing else here is called, and without `boundMerge` no {@link merge}. A missing
   * sign-in takes nothing away: it is an answer that did not come.
   */
  readonly capabilities: {
    readonly changeRequests: boolean;
    readonly boundMerge: boolean;
    readonly mergedHeads: boolean;
  };
  /** The change requests of `branch`, newest first, read now: never an answer from before. */
  requests(branch: string): Promise<HostAnswer<readonly ClosingRequest[]>>;
  /** The merged change requests of these branches, read now like {@link requests}. */
  merged(branches: readonly string[]): Promise<HostAnswer<readonly MergedChange[]>>;
  /** Opens a change request, once. */
  create(input: ArchiveRequestInput): Promise<HostAnswer<Creation>>;
  /**
   * Asks for the merge, once, bound to `headCommit` and under every rule of the host. No answer means
   * that nothing was sent.
   */
  merge(input: ArchiveMergeInput): Promise<HostAnswer<Merging>>;
  /** Closes it without a merge while `headCommit` is its newest commit. */
  close(input: {
    readonly number: number;
    readonly headCommit: string;
  }): Promise<HostAnswer<Closing>>;
}

/** No answer: what was asked for surely did not happen, and it can be asked again. */
export type HostAnswer<T> =
  | { readonly ok: true; readonly value: T }
  | {
      readonly ok: false;
      /** `no-access`: the host refuses this account, or the repository is not at this address. */
      readonly reason: 'signed-out' | 'no-access' | 'silent';
      /** Nothing may be sent before. */
      readonly retryAt?: string;
    };

/** A change request as a closing needs it. */
export interface ClosingRequest {
  readonly number: number;
  readonly url: string;
  readonly state: 'open' | 'closed' | 'merged';
  /** The branch it is merged into. */
  readonly base: string;
  /** Its newest commit at the host. */
  readonly headCommit: string;
  /** With `merged`: the commit of `base` that brought it. */
  readonly mergeCommit?: string;
  /** Absent: the checks cannot be read. `none`: the repository surely has none. */
  readonly ci?: 'none' | 'not-started' | 'running' | 'waiting' | 'failed' | 'passed';
  /** Absent: it is not open, or the host does not say. */
  readonly merge?: {
    /**
     * `ready` only when the host allows it and CI passed or there is none; `underway`: the host merges
     * it without being asked again, from its queue or by itself. `unchecked`, only with `not-started`:
     * it has no check, and the host surely requires none and allows the merge.
     */
    readonly state: 'ready' | 'unchecked' | 'blocked' | 'checking' | 'underway' | 'other';
    readonly blockers: readonly MergeBlockerKind[];
  };
}

export type MergeBlockerKind =
  | 'draft'
  | 'conflict'
  | 'changes-requested'
  /** The host requires a branch with everything `base` has. */
  | 'behind'
  | 'review'
  | 'conversations'
  | 'other';

export interface ArchiveRequestInput {
  readonly branch: string;
  readonly base: string;
  readonly title: string;
  readonly description: string;
}

export interface ArchiveMergeInput {
  readonly number: number;
  readonly branch: string;
  readonly base: string;
  readonly headCommit: string;
  /** Merge it only if it still is `unchecked` in a read made right before. */
  readonly withoutChecks?: boolean;
}

/** `unknown`: it was sent and has no answer, so it may have happened. */
export type Creation =
  | { readonly outcome: 'created'; readonly number: number; readonly url: string }
  /** The branch has an open one into the same base. */
  | { readonly outcome: 'exists' }
  | { readonly outcome: 'refused'; readonly reason: CreationRefusal }
  | { readonly outcome: 'unknown' };

/** `refused`: for a reason the host gives only as a text, which stays there. */
export type CreationRefusal = 'nothing-new' | 'base-not-found' | 'branch-not-found' | 'refused';

export type Merging =
  | { readonly outcome: 'merged' }
  /** The host does not merge it, for sure: nothing runs there. */
  | { readonly outcome: 'refused'; readonly reason: MergeRefusal }
  /**
   * With `withoutChecks`: it is not `unchecked` any more, for example because a check appeared, and was
   * not merged. The next look judges it anew.
   */
  | { readonly outcome: 'stale' }
  /** It runs, waits in a queue or has no answer. */
  | { readonly outcome: 'unknown' };

/** `new-commits`: it has a newer commit; `changed`: another base or method; `refused`: see above. */
export type MergeRefusal = 'new-commits' | 'changed' | 'blocked' | 'not-open' | 'refused';

/** `other-commit`: it has a newer commit and was left open. `gone`: there is none with this number. */
export type Closing = 'closed' | 'merged' | 'other-commit' | 'gone' | 'unknown';
