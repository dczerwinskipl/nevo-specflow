/**
 * The one decision of what a branch update's journal stage and Git's state mean together (#264,
 * ADR 0038 D3 and D12): after each Git step, on every read of an open update, and after a crash.
 * Every move is taken on positive evidence only; anything the stage does not expect is
 * `recovery-required` with the facts. Pure.
 */
import type { BranchUpdateJournal, BranchUpdateRecoveryFacts, BranchUpdateStage } from './model';

/** What Git shows in the checkout, read in one pass (see `readMergeEvidence`). */
export interface MergeEvidence {
  /** HEAD, when it resolves. */
  readonly head?: string;
  /** The branch HEAD is attached to (short name); absent when detached. */
  readonly branch?: string;
  /** `MERGE_HEAD`, when a merge is in progress. */
  readonly mergeHead?: string;
  /** Another Git operation in progress (`CHERRY_PICK_HEAD`, `rebase-merge`, ...). */
  readonly otherOperation?: string;
  readonly indexLocked: boolean;
  /** How many paths have unmerged index entries. */
  readonly unmerged: number;
  /** No staged, modified or untracked path against HEAD (ignored files excepted). */
  readonly clean: boolean;
  /** No unstaged change and no untracked file against the index. */
  readonly worktreeMatchesIndex: boolean;
  /** The trees (of those asked about) the index equals exactly; none while entries are unmerged. */
  readonly indexMatches: readonly string[];
  /** HEAD's commit: its parents, its tree, and whether it is this operation's Engine commit. */
  readonly headCommit?: {
    readonly parents: readonly string[];
    readonly tree: string;
    readonly ours: boolean;
  };
}

export type EvidenceDecision =
  /** The stage still holds. */
  | { readonly action: 'stay' }
  | { readonly action: 'conflicts' }
  | { readonly action: 'merged-clean' }
  /** `commit-initiated` or `merged-clean`: (re)commit the pinned tree. */
  | { readonly action: 'commit' }
  /** `abort-initiated`: abort again. */
  | { readonly action: 'abort' }
  | {
      readonly action: 'completed';
      readonly outcome: 'merged' | 'concluded-outside';
      readonly sha: string;
      /** The branch holds the Engine's merge commit; Git still shows the merge in progress. */
      readonly merging?: true;
    }
  | {
      readonly action: 'aborted';
      readonly outcome: 'aborted' | 'aborted-outside' | 'not-started';
    }
  | {
      readonly action: 'recovery-required';
      readonly reason: string;
      readonly facts: BranchUpdateRecoveryFacts;
    };

/** The facts a `recovery-required` record keeps. */
export function factsOf(evidence: MergeEvidence): BranchUpdateRecoveryFacts {
  return {
    ...(evidence.head !== undefined ? { head: evidence.head } : {}),
    ...(evidence.branch !== undefined ? { branch: evidence.branch } : {}),
    ...(evidence.mergeHead !== undefined ? { mergeHead: evidence.mergeHead } : {}),
    unmerged: evidence.unmerged,
    indexLocked: evidence.indexLocked,
    ...(evidence.otherOperation !== undefined ? { otherOperation: evidence.otherOperation } : {}),
  };
}

/** Decides what `stage` of `journal` becomes given `evidence`. Pure. */
export function decideFromEvidence(
  journal: Pick<BranchUpdateJournal, 'plan' | 'mergedIndexTree' | 'commit'> & {
    readonly stage: BranchUpdateStage;
  },
  evidence: MergeEvidence,
): EvidenceDecision {
  const { plan } = journal;
  const required = (reason: string): EvidenceDecision => ({
    action: 'recovery-required',
    reason,
    facts: factsOf(evidence),
  });
  if (evidence.indexLocked) {
    // A stage waiting for the owner changes nothing: a lock is transient there (Continue and Abort
    // refuse it), never a move to recovery-required.
    return journal.stage === 'conflicts' || journal.stage === 'recovery-required'
      ? { action: 'stay' }
      : required('index-locked');
  }

  if (evidence.otherOperation !== undefined) {
    return required('other-git-operation');
  }

  if (evidence.branch !== plan.branch) {
    return required('branch-changed');
  }

  const atHead = evidence.head === plan.head;
  const merging = evidence.mergeHead === plan.mergeCommit;
  const noMerge = evidence.mergeHead === undefined;
  const parents = evidence.headCommit?.parents ?? [];
  // HEAD moved to a merge commit of (H, T'): concluded, by the Engine or with plain Git. The Engine
  // moves the branch before it ends the merge, so a stop in between leaves `MERGE_HEAD`.
  const concluded =
    !atHead &&
    (noMerge || (merging && evidence.headCommit?.ours === true)) &&
    evidence.head !== undefined &&
    parents.length === 2 &&
    parents[0] === plan.head &&
    parents[1] === plan.mergeCommit;
  const completed = (): EvidenceDecision =>
    evidence.headCommit?.ours === true
      ? {
          action: 'completed',
          outcome: 'merged',
          sha: evidence.head!,
          ...(merging ? { merging } : {}),
        }
      : { action: 'completed', outcome: 'concluded-outside', sha: evidence.head! };

  switch (journal.stage) {
    case 'reserved':
      return atHead && noMerge && evidence.clean
        ? { action: 'aborted', outcome: 'not-started' }
        : required('unexpected-state');
    case 'merge-initiated':
      if (atHead && noMerge) {
        return evidence.clean
          ? { action: 'aborted', outcome: 'not-started' }
          : required('partial-merge');
      }

      // No unmerged entry is not a clean merge: `rerere.autoupdate` stages recorded resolutions
      // of a merge Git reported as conflicted. Only the merge step, which saw Git's exit status,
      // may take `merged-clean` as a clean merge; recovery reviews it (see `settleFromEvidence`).
      if (atHead && merging) {
        return evidence.unmerged > 0 ? { action: 'conflicts' } : { action: 'merged-clean' };
      }

      return concluded ? completed() : required('unexpected-state');
    case 'merged-clean':
      if (atHead && merging) {
        return evidence.unmerged === 0 &&
          evidence.worktreeMatchesIndex &&
          journal.mergedIndexTree !== undefined &&
          evidence.indexMatches.includes(journal.mergedIndexTree)
          ? { action: 'commit' }
          : { action: 'conflicts' };
      }

      if (atHead && noMerge && evidence.clean) {
        return { action: 'aborted', outcome: 'aborted-outside' };
      }

      return concluded ? completed() : required('unexpected-state');
    case 'conflicts':
      if (atHead && merging) {
        return { action: 'stay' };
      }

      if (atHead && noMerge && evidence.clean) {
        return { action: 'aborted', outcome: 'aborted-outside' };
      }

      return concluded ? completed() : required('unexpected-state');
    case 'staging':
      // Continue was staging the reviewed files: whatever it staged, the owner reviews again.
      if (atHead && merging) {
        return { action: 'conflicts' };
      }

      if (atHead && noMerge && evidence.clean) {
        return { action: 'aborted', outcome: 'aborted-outside' };
      }

      return concluded ? completed() : required('unexpected-state');
    case 'commit-initiated':
      if (concluded) {
        return evidence.headCommit?.ours === true &&
          evidence.headCommit.tree !== journal.commit?.tree
          ? required('unexpected-commit-content')
          : completed();
      }

      if (atHead && merging) {
        return evidence.unmerged === 0 &&
          journal.commit !== undefined &&
          evidence.indexMatches.includes(journal.commit.tree)
          ? { action: 'commit' }
          : { action: 'conflicts' };
      }

      return required('unexpected-state');
    case 'abort-initiated':
      if (atHead && noMerge) {
        return { action: 'aborted', outcome: 'aborted' };
      }

      return atHead && merging ? { action: 'abort' } : required('unexpected-state');
    case 'recovery-required':
      if (concluded) {
        return completed();
      }

      if (atHead && merging) {
        return { action: 'conflicts' };
      }

      if (atHead && noMerge && evidence.clean) {
        return { action: 'aborted', outcome: 'aborted-outside' };
      }

      return required('unexpected-state');
    case 'completed':
    case 'aborted':
      return { action: 'stay' };
  }
}
