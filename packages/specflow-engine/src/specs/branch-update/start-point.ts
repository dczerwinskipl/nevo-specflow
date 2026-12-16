/**
 * The decision rule of "Update from start point" (#264, design 1.1, owner decision Q1): an advanced
 * mode the owner chooses explicitly, never a detected squash. The one recorded fact it rests on is
 * the start commit F: the parent of the Specification's Create commit (`Nevo-Kind:
 * specification-create`, `Nevo-Spec: <id>`) on the branch's first-parent history. Pure.
 */

/** What Git says about the start commit, read by `readStartPointFacts`. */
export interface StartPointFacts {
  /**
   * The checkout is a linked worktree the Specification's own Create made (the workspace records
   * `createdFor`) and is still on the branch Create made for it. Otherwise the commit before the
   * Create commit is not where this branch started (a Create into an existing checkout, or another
   * Specification's worktree: F would be the branch's own earlier work). Other Specifications'
   * Create commits on the history (a parent Specification's branch it started from, Creates merged
   * into the integration branch) do not matter.
   */
  readonly createdCheckout: boolean;
  /**
   * The linked checkout was registered before `createdFor` was recorded and no Create journal
   * names its Specification: nothing says which Create made it.
   */
  readonly creationUnrecorded?: boolean;
  /** F; absent when no Create commit of the Specification is on the first-parent history. */
  readonly startCommit?: string;
  /** The Create commit has no parent (it began the history): there is no F. */
  readonly createIsRoot?: boolean;
  /** F is an ancestor of (or equal to) the integration tip T. */
  readonly startInIntegration?: boolean;
  /** merge-base(HEAD, T). */
  readonly mergeBaseOfHead?: string;
  /** merge-base(F, T). */
  readonly mergeBaseOfStart?: string;
}

export type StartPointVerdict =
  | { readonly status: 'available'; readonly startCommit: string }
  /** The normal base already is F or newer: the standard update is all there is. */
  | { readonly status: 'not-applicable'; readonly reason: 'start-in-integration' }
  | {
      readonly status: 'unavailable';
      /**
       * `creation-not-recorded`: the linked checkout was created before SpecFlow recorded which
       * Specification's Create made it; `no-create-commit`: no Create commit of the Specification on the branch's first-parent
       * history (an older Specification, a Create into an existing checkout, a rewritten history);
       * `no-start-commit`: the Create commit began the history; `merged-since-start`: the branch
       * merged the integration branch after it started, so F is not the base any more (the
       * squash of the branch's own earlier work is not recorded anywhere); `no-merge-base`.
       */
      readonly reason:
        | 'not-created-checkout'
        | 'creation-not-recorded'
        | 'no-create-commit'
        | 'no-start-commit'
        | 'merged-since-start'
        | 'no-merge-base';
    };

export function decideStartPoint(facts: StartPointFacts): StartPointVerdict {
  if (!facts.createdCheckout) {
    return {
      status: 'unavailable',
      reason: facts.creationUnrecorded === true ? 'creation-not-recorded' : 'not-created-checkout',
    };
  }

  if (facts.startCommit === undefined) {
    return {
      status: 'unavailable',
      reason: facts.createIsRoot === true ? 'no-start-commit' : 'no-create-commit',
    };
  }

  if (facts.startInIntegration === true) {
    return { status: 'not-applicable', reason: 'start-in-integration' };
  }

  if (facts.mergeBaseOfHead === undefined || facts.mergeBaseOfStart === undefined) {
    return { status: 'unavailable', reason: 'no-merge-base' };
  }

  if (facts.mergeBaseOfHead !== facts.mergeBaseOfStart) {
    return { status: 'unavailable', reason: 'merged-since-start' };
  }

  return { status: 'available', startCommit: facts.startCommit };
}
