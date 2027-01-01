import type { PublicClosing } from '@nevo/specflow-engine';
import type {
  ArchivedSpecOverviewItem,
  CurrentSpecOverviewItem,
  CurrentSpecWorkflow,
} from '@nevo/specflow-contracts/specs/overview';

export interface SpecProgressRecord {
  readonly completed: number;
  readonly total: number;
}

export interface SpecPullRequestRecord {
  readonly number: number;
  readonly url: string;
}

export interface SpecOverviewRecord {
  readonly id: string;
  readonly title: string;
  readonly key?: string;
  readonly pullRequests?: readonly SpecPullRequestRecord[];
  readonly tags?: readonly string[];
  /** Absent when its checkout could not be read. */
  readonly updatedAt?: string;
  readonly progress: SpecProgressRecord | null;
  /** It is being closed through a pull request; with `closedAt` it is closed. */
  readonly closing?: PublicClosing;
}

export type CurrentSpecAttentionReasonRecord =
  'input' | 'decision' | 'review' | 'blocked' | 'approval';

export type CurrentSpecSignalKindRecord = 'attention' | 'ready' | 'working' | 'issue' | 'quiet';

export type CurrentSpecTargetRecord =
  | { readonly kind: 'specification'; readonly specId: string }
  | { readonly kind: 'task'; readonly specId: string; readonly taskId: string }
  | { readonly kind: 'session'; readonly specId: string; readonly sessionId: string };

export interface CurrentSpecSignalRecord {
  readonly id: string;
  readonly kind: CurrentSpecSignalKindRecord;
  readonly label: string;
  readonly reason?: string;
  readonly attentionReason?: CurrentSpecAttentionReasonRecord;
  readonly count?: number;
  readonly priority: number;
  readonly target: CurrentSpecTargetRecord;
}

/** Where the Specification's workflow run stands (the Overview's Now position). */
export type CurrentSpecWorkflowRecord = CurrentSpecWorkflow;

/** The row's lead attention item, the Overview's own record, with the Tasks it names. */
export type CurrentSpecAttentionRecord = NonNullable<CurrentSpecOverviewItem['attention']>;

/** Why the Specification's workflow could not be read. */
export type CurrentSpecUnreadableReason = NonNullable<
  CurrentSpecOverviewItem['unreadable']
>['reason'];

export interface CurrentSpecRecord extends SpecOverviewRecord {
  /**
   * Where the Specification's workflow run stands; `null` when it cannot be read. It is the only
   * progress there is: the manifest has no status.
   */
  readonly workflow: CurrentSpecWorkflowRecord | null;
  /**
   * The lead attention item: the first the Overview shows as Needs you, else the first item; absent
   * without one.
   */
  readonly attention?: CurrentSpecAttentionRecord;
  /** Present when `workflow` is `null` because the workflow could not be read. */
  readonly unreadable?: { readonly reason: CurrentSpecUnreadableReason };
  readonly signals: readonly CurrentSpecSignalRecord[] | null;
  readonly currentExecutions:
    | readonly {
        readonly sessionId: string;
        readonly agentRole: string;
        readonly taskIds: readonly string[];
      }[]
    | null;
}

export interface ArchivedSpecRecord extends SpecOverviewRecord {
  readonly completedAt?: string;
  readonly archivedAt?: string;
  readonly unreadable?: ArchivedSpecOverviewItem['unreadable'];
}
