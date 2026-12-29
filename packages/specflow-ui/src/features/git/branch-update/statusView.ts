import type { GitOperation } from '@nevo/specflow-contracts/documents';
import type { BranchUpdateOperation, ContinueReadiness } from '@nevo/specflow-contracts/specs';
import type { HeldUpdate } from './blockerText';
import type { ReactNode } from 'react';
import type { BranchUpdateAbortReport, BranchCommit } from './api';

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

/** The merge in progress and the owner's part in it. */
export interface MergeView {
  readonly operationId: string;
  readonly conflicts: readonly ConflictFile[];
  readonly readiness: ContinueReadiness | undefined;
  /**
   * `conflicts`: nothing resolved yet and no agent chosen; `resolving`: an agent's Turn holds the
   * checkout; `review`: the owner checks and concludes.
   */
  readonly mode: 'conflicts' | 'resolving' | 'review';
  readonly resolver?: ResolverView | undefined;
  /** Stop agent sent and not confirmed yet, or not confirmed in time. */
  readonly stop?: 'stopping' | 'failed' | undefined;
  /** The owner stopped the agent in this screen. */
  readonly stoppedByOwner?: boolean;
  /** The agent's Turn ended without completing (a usage limit, its process ended): why. */
  readonly agentStopped?: string | undefined;
  /** Resolve locally chosen. */
  readonly local: boolean;
  readonly included: ReadonlySet<string>;
  /** Conflicts the owner keeps as Git left them. */
  readonly accepted: ReadonlySet<string>;
  readonly reviewed: boolean;
  /** The readiness shown is the one before the owner's last choice, still being read again. */
  readonly rechecking?: boolean;
  /** Continue or Abort is waiting for its answer, or the merge is read again after an operation. */
  readonly busy?: boolean;
}

/** What the Branch status section shows, beyond the ahead/behind counts. */
export type BranchStatusView =
  | { readonly kind: 'loading' }
  /** An update of this page just ended: how the branch stands now is being read. */
  | { readonly kind: 'read-again' }
  | { readonly kind: 'up-to-date' }
  | {
      readonly kind: 'behind';
      readonly bothSides: number;
      /** What holds the update; without blockers it can run. */
      readonly held: HeldUpdate;
      /** Advanced is offered only when the start-point rule applies (ADR 0038 D11). */
      readonly startPoint: boolean;
      /** Read before the page's last operation ended: the update waits for the next read. */
      readonly waiting: boolean;
    }
  | {
      readonly kind: 'refused';
      readonly reason: 'not-configured' | 'missing-ref';
      readonly candidates?: readonly string[];
    }
  | { readonly kind: 'working' }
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

/** How the last update ended in this screen: merged, or the facts Abort verified. */
export type BranchUpdateEnded =
  | { readonly kind: 'completed' }
  | { readonly kind: 'aborted'; readonly report: BranchUpdateAbortReport };

/** The branch the counts were read against: `origin/main`, or a `local` one (`main`). */
export interface ComparedWith {
  readonly name: string;
  readonly local: boolean;
}

/** What the project's Git remote adds to the section (`../remote`); absent: no remote. */
export interface BranchStatusRemote {
  /**
   * What the branch is compared with, when it was fetched, and Fetch; in place of the plain line.
   * Without `source` nothing was compared (the branch to compare with is missing): Fetch alone.
   */
  readonly comparison: (source: ComparedWith | undefined) => ReactNode;
  /** Under it: a fetch that failed, the local integration branch behind the remote's. */
  readonly notices?: ReactNode;
  /** What Git printed about the last notice: a row of its own, so opening it moves no action. */
  readonly noticeDetails?: ReactNode;
}

/** What the section's actions do; each names the update it acts on. */
export interface BranchStatusActions {
  readonly onUpdate: () => void;
  readonly onStartPoint: () => void;
  readonly onLoadIncoming: () => void;
  readonly incoming: readonly BranchCommit[] | undefined;
  readonly onResolveWithAgent: () => void;
  readonly onResolveLocally: () => void;
  readonly onContinue: () => void;
  readonly onAbort: () => void;
  readonly onStopAgent: () => void;
  readonly onStopAndAbort: () => void;
  readonly onCheckAgain: () => void;
  readonly onOpenSession: (sessionId: string) => void;
  /** Absent where the Changes page is not available: no link offered. */
  readonly onViewChanges?: (() => void) | undefined;
  readonly onOpenDocuments: () => void;
  readonly onInclude: (path: string, included: boolean) => void;
  readonly onAccept: (path: string, accepted: boolean) => void;
  readonly onReviewed: (reviewed: boolean) => void;
  /** What holds the update (`git-operation-in-progress`), by name; the blocker does not carry it. */
  readonly gitOperation?: Partial<GitOperation> | undefined;
}
