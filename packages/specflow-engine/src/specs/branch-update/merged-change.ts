/** A merged change request, as the host names it. */
export interface MergedChange {
  /** `#82`. */
  readonly reference: string;
  /** The last commit it brought (H). */
  readonly headCommit: string;
  /**
   * The ref of the host that still has it when the branch is gone, `refs/pull/82/head`; absent: it has
   * none.
   */
  readonly headRef?: string;
  /** The commit of the base branch that brought it (M): the last one of a rebase. */
  readonly mergeCommit: string;
  readonly base: string;
}

/** `unknown`: the host was never read and does not answer, so the branch may have merged work. */
export type MergedFacts = readonly MergedChange[] | 'unknown';
