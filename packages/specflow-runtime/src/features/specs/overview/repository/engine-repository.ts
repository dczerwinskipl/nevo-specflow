import { createHash } from 'node:crypto';
import {
  readCanonicalSpecSources,
  type CanonicalSpecSource,
  type ClosedSpecification,
  type PublicClosing,
  type SpecFlowEngine,
} from '@nevo/specflow-engine';

import type { ReadClosings } from '../../closing/closings';
import type {
  ArchivedSpecRecord,
  CurrentSpecAttentionRecord,
  CurrentSpecRecord,
  CurrentSpecUnreadableReason,
  CurrentSpecSignalRecord,
  CurrentSpecWorkflowRecord,
  SpecOverviewRecord,
  SpecProgressRecord,
} from './model';
import type { SpecsOverviewRepository } from './read-repository';

/**
 * What the Specs list shows of one Specification's execution, one Engine read of it: the Task
 * progress, where its workflow run stands, how many attention items it has (the Overview's
 * Requires attention) and the first of them, as the Overview lists it.
 */
export interface OverviewExecutionRecord {
  readonly progress: SpecProgressRecord;
  readonly workflow: CurrentSpecWorkflowRecord;
  readonly attention: number;
  readonly firstAttention?: CurrentSpecAttentionRecord;
}

/** One Specification's execution as the list reads it, or why it could not be read. */
export type OverviewExecutionRead =
  | ({ readonly kind: 'read' } & OverviewExecutionRecord)
  | { readonly kind: 'unreadable'; readonly reason: CurrentSpecUnreadableReason };

/**
 * The execution of each listed Specification from the workflow owner (the Engine's runs and Task
 * resources), or why it could not be read.
 */
export type OverviewExecution = (
  specIds: readonly string[],
) => Promise<ReadonlyMap<string, OverviewExecutionRead>>;

/**
 * The workflow's attention items as one attention signal on the Specification: the list classifies
 * and counts them; their reasons and actions are the Overview's.
 */
export function workflowAttentionSignal(
  specId: string,
  count: number,
): CurrentSpecSignalRecord | undefined {
  return count > 0
    ? {
        id: 'workflow-attention',
        kind: 'attention',
        label: 'Requires attention',
        count,
        priority: 0,
        target: { kind: 'specification', specId },
      }
    : undefined;
}

/**
 * Live Overview projection of Engine-verified canonical manifests, with the execution the workflow
 * owner reports. One whose checkout cannot be read keeps a row that says why. Never reads
 * generated indexes, primary fallbacks or demonstration records.
 */
export function createEngineSpecsOverviewRepository(
  engine: SpecFlowEngine,
  execution?: OverviewExecution,
  /** `undefined`: they cannot be read. */
  closings?: () => Promise<ReadClosings | undefined>,
): SpecsOverviewRepository {
  async function read(isVisibleSpec?: (specId: string) => boolean) {
    // First: one that is over by the time the sources are read is in the archive there.
    const closing = closings && (await closings());
    const isUnreadable = closings !== undefined && closing === undefined;
    const discovered = await readCanonicalSpecSources(engine, isVisibleSpec, { committed: true });
    const executions: ReadonlyMap<string, OverviewExecutionRead> =
      (await execution?.(
        discovered.filter(({ status }) => status === 'available').map(({ specId }) => specId),
      )) ?? new Map();
    const projected = discovered.map((item) => {
      const closes = {
        closing: closing?.closings.get(item.specId),
        closed: closing?.closed.get(item.specId),
      };

      return item.status === 'available'
        ? project(item, executions.get(item.specId), closes)
        : projectUnreadable(item, closes);
    });
    const unreadable = isUnreadable ? { closingsUnreadable: true as const } : {};
    const revision = createHash('sha256')
      .update(JSON.stringify(isUnreadable ? [projected, unreadable] : projected))
      .digest('hex');

    return { items: projected, shared: { revision, ...unreadable } };
  }

  return {
    async readCurrent(isVisibleSpec) {
      const snapshot = await read(isVisibleSpec);

      return {
        ...snapshot.shared,
        items: snapshot.items
          .filter((item) => item.location === 'active')
          .map((item) => item.current),
      };
    },
    async readArchive(isVisibleSpec) {
      const snapshot = await read(isVisibleSpec);

      return {
        ...snapshot.shared,
        items: snapshot.items
          .filter((item) => item.location === 'archive')
          .map((item) => item.archive),
      };
    },
  };
}

type AvailableSource = Extract<CanonicalSpecSource, { status: 'available' }>;

interface Closes {
  readonly closing: PublicClosing | undefined;
  readonly closed: ClosedSpecification | undefined;
}

type UnreadableSource = Exclude<CanonicalSpecSource, AvailableSource>;

const UNUSABLE = {
  mismatch: 'worktree-mismatch',
  invalid: 'manifest-invalid',
  unreadable: 'worktree-unreadable',
} as const;

function unreadableReasonOf(item: UnreadableSource) {
  switch (item.status) {
    case 'workspace_unavailable':
      return 'worktree-missing';
    case 'workspace_unusable':
      return UNUSABLE[item.cause];
    case 'manifest_missing':
      return 'manifest-missing';
  }
}

/** Of the Close through a pull request that archived it; of any other nothing is known. */
function closedFacts(
  closed: ClosedSpecification | undefined,
): Pick<ArchivedSpecRecord, 'archivedAt' | 'pullRequests'> {
  if (closed === undefined) {
    return {};
  }

  const { closedAt, changeRequest } = closed;

  return {
    archivedAt: closedAt,
    ...(changeRequest !== undefined ? { pullRequests: [changeRequest] } : {}),
  };
}

/** Only named, by what Git still knows of it; its branch or its id when that is nothing. */
function projectUnreadable(item: UnreadableSource, { closing, closed }: Closes) {
  const { branch, specification } = item.committed ?? {};
  const common: SpecOverviewRecord = {
    id: item.specId,
    title: specification?.title ?? branch ?? item.specId,
    ...(specification?.key !== undefined ? { key: specification.key } : {}),
    progress: null,
    ...(closing ? { closing } : {}),
  };
  const unreadable = { reason: unreadableReasonOf(item) } as const;
  const current: CurrentSpecRecord = {
    ...common,
    workflow: null,
    unreadable,
    signals: null,
    currentExecutions: null,
  };
  const archive: ArchivedSpecRecord = {
    ...common,
    ...closedFacts(closed),
    unreadable,
  };

  return {
    location:
      closing?.closedAt !== undefined
        ? ('archive' as const)
        : (specification?.location ?? 'active'),
    current,
    archive,
    evidence: { workspaceId: item.workspaceId, binding: item.binding },
  };
}

function project(
  item: AvailableSource,
  read: OverviewExecutionRead | undefined,
  { closing, closed }: Closes,
) {
  const spec = item.specification;
  const execution = read?.kind === 'read' ? read : null;
  const attention = execution
    ? workflowAttentionSignal(item.specId, execution.attention)
    : undefined;
  const common: SpecOverviewRecord = {
    id: item.specId,
    title: spec.title,
    // The key Create gave it; a Specification created before keys has none (shown as absent).
    ...(spec.key !== undefined ? { key: spec.key } : {}),
    updatedAt: item.sourceUpdatedAt,
    progress: execution?.progress ?? null,
    ...(closing ? { closing } : {}),
  };
  const current: CurrentSpecRecord = {
    ...common,
    // Where the workflow run stands (the manifest has no status).
    workflow: execution?.workflow ?? null,
    ...(execution?.firstAttention ? { attention: execution.firstAttention } : {}),
    // The row says it could not read the workflow, and why.
    ...(read?.kind === 'unreadable' ? { unreadable: { reason: read.reason } } : {}),
    // The workflow's own attention. The list read adds the rest of the Overview's Requires
    // attention (Sessions waiting for input, interrupted agent attempts; `row-attention.ts`).
    // `currentExecutions` is never derived from Session associations: an association says what a
    // Session is about, not that it runs a step of this Specification.
    signals: execution ? (attention ? [attention] : []) : null,
    currentExecutions: [],
  };
  const archive: ArchivedSpecRecord = {
    ...common,
    ...closedFacts(closed),
  };

  return {
    // The archive is in the integration branch, although the worktree still has the files as active.
    location: closing?.closedAt !== undefined ? 'archive' : spec.location,
    current,
    archive,
    // Canonical metadata changes must change revision even if DTO projection
    // cannot yet represent that property (e.g. status or priority).
    evidence: {
      ...spec,
      workspaceId: item.workspaceId,
      binding: item.binding,
      sourceRevision: item.sourceRevision,
    },
  };
}
