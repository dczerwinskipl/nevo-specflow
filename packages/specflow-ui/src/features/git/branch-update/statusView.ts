import type { GitOperation } from '@nevo/specflow-contracts/documents';
import type { BranchUpdateOperation, ContinueReadiness } from '@nevo/specflow-contracts/specs';
import type { BranchUpdateAbortReport } from './api';
import type { ReadFile } from './useMergeReview';

export type ConflictKind = BranchUpdateOperation['conflicts'][number]['kind'];

/**
 * A conflicted file as the screen shows it, in the Engine's own readiness terms (`resolution`):
 * `open` (markers left), `resolved`, `choice-required` (a conflict without markers as Git left it:
 * nothing shows it resolved) and `accepted` (kept as Git left it).
 */
export interface ConflictFile {
  readonly path: string;
  readonly kind: ConflictKind;
  readonly state: ContinueReadiness['conflicts'][number]['resolution'];
  /** The working file exists: keeping it as Git left it keeps the file, else its deletion. */
  readonly present: boolean;
  /** The path one side renamed it from, when Git names a single source. */
  readonly from?: string | undefined;
}

/** The agent resolving, as named and linked. */
export interface ResolverView {
  /** "Claude · Opus 4.7", from the agent recorded when its Turn ran. */
  readonly agent: string | undefined;
  readonly sessionId: string;
  readonly sessionTitle: string;
}

/** What the owner and an agent did with a merge that waits, and what Continue still needs. */
export interface MergeView {
  readonly operationId: string;
  /** With the owner's choices counted in; `undefined` until it is read for them. */
  readonly readiness: ContinueReadiness | undefined;
  readonly resolver?: ResolverView | undefined;
  /** Stop agent sent and not confirmed yet, or not confirmed in time. */
  readonly stop?: 'stopping' | 'failed' | undefined;
  /** The owner stopped the agent in this screen. */
  readonly stoppedByOwner?: boolean;
  /** The agent's Turn ended without completing (a usage limit, its process ended): why. */
  readonly agentStopped?: string | undefined;
  /** Files outside the conflicts that go into the merge commit. */
  readonly included: ReadonlySet<string>;
  /** Conflicts the owner keeps as Git left them. */
  readonly accepted: ReadonlySet<string>;
  /** The files that were read and are still the same. */
  readonly reviewed: ReadonlySet<string>;
  /** Read, and other now: the files that changed since, none when it is not known which. */
  readonly changed?: readonly string[] | undefined;
  /** The readiness shown is the one before the owner's last choice, still being read again. */
  readonly rechecking?: boolean;
  /** Reading it again failed. */
  readonly isUnread?: boolean;
  readonly isFinishing?: boolean;
  /** Continue or Abort is waiting for its answer, or the merge is read again after an operation. */
  readonly busy?: boolean;
}

/** There is no integration branch to compare with, or none that is set. */
export interface RefusedView {
  readonly kind: 'refused';
  readonly reason: 'not-configured' | 'missing-ref';
  readonly candidates?: readonly string[];
}

/** An update that is open, or why there can be none. */
export type BranchUpdateView =
  | RefusedView
  /** The Engine changes Git: it ends on its own. */
  | { readonly kind: 'working'; readonly stage: string }
  | ({ readonly kind: 'merge' } & MergeView)
  | {
      readonly kind: 'recovery';
      readonly operationId: string;
      readonly checking: boolean;
      /** Git shows the merge concluded or aborted with plain Git: Check again records it. */
      readonly observed?: 'concluded-outside' | 'aborted-outside' | undefined;
      /** The last Check again found the same: what to do is said, not only the button again. */
      readonly stillUnresolved?: boolean;
    };

/** How the last update of this page ended: merged, or the facts Abort verified. */
export type BranchUpdateEnded =
  /** `target`: what was merged, as the page's sentences say it. */
  | { readonly kind: 'completed'; readonly target: string }
  | { readonly kind: 'aborted'; readonly report: BranchUpdateAbortReport };

/** Where the reasons of a held update lead. */
export interface CheckoutLinks {
  readonly onOpenSession: (sessionId: string) => void;
  /** Absent where the uncommitted files cannot be shown: no link offered. */
  readonly onViewChanges?: (() => void) | undefined;
  readonly onOpenDocuments: () => void;
  /** What holds the update (`git-operation-in-progress`), by name; the blocker does not carry it. */
  readonly gitOperation?: Partial<GitOperation> | undefined;
}

/** What the owner does with an open update. */
export interface MergeActions {
  readonly onResolveWithAgent: () => void;
  readonly onContinue: () => void;
  readonly onAbort: () => void;
  readonly onStopAgent: () => void;
  readonly onStopAndAbort: () => void;
  readonly onCheckAgain: () => void;
  readonly onInclude: (path: string, included: boolean) => void;
  readonly onAccept: (path: string, accepted: boolean) => void;
  /** These files were read, as the page shows them. */
  readonly onReview: (files: readonly ReadFile[]) => void;
  readonly onUndoReview: (paths: readonly string[]) => void;
  /** Reads again what Continue needs. */
  readonly onReadAgain: () => void;
}
