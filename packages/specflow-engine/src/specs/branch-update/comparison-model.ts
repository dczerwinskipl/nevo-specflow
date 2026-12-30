import type { CommitFilePatch } from '@nevo/specflow-contracts/documents';

/**
 * What a branch has that its integration branch does not (ADR 0048, decisions 21 and 22). The Runtime's
 * contract says what each state and reason means.
 */

/** Most paths one list names; its `total` is always whole. */
export const COMPARED_PATHS_MAX = 10_000;

export interface ComparedPaths {
  readonly paths: string[];
  readonly total: number;
}

export type PredictedConflicts =
  | { readonly state: 'none' }
  | ({ readonly state: 'exact' } & ComparedPaths)
  | { readonly state: 'unknown'; readonly reason: 'git-too-old' | 'merge-program' | 'failed' };

export interface BranchHistoryCounts {
  readonly total: number;
  readonly merged: { readonly reference: string; readonly count: number }[];
  readonly rest: number;
}

export type BranchIntegration =
  | { readonly state: 'integrated' }
  | ({
      readonly state: 'changes';
      readonly base: string;
      readonly takenBack?: ComparedPaths & {
        readonly references: string[];
        readonly base: string;
      };
    } & ComparedPaths)
  | {
      readonly state: 'unknown';
      readonly reason:
        | 'host-unread'
        | 'merged-without-request'
        | 'merged-commits-missing'
        | 'history-rewritten'
        | 'git-too-old'
        | 'merge-program'
        | 'failed';
    };

export interface BranchComparison {
  readonly head: string;
  readonly tip: string;
  readonly conflicts: PredictedConflicts;
  readonly commits: BranchHistoryCounts;
  readonly integration: BranchIntegration;
  readonly changedLater?: { readonly reference?: string; readonly files: number }[];
}

export interface ConflictPatchesRequest {
  readonly head: string;
  readonly tip: string;
  readonly paths: readonly string[];
  readonly full?: true;
}

export interface ConflictPatches {
  readonly head: string;
  readonly tip: string;
  readonly files: CommitFilePatch[];
}
