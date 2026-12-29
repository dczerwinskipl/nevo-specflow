import {
  listingFailureOf,
  readSpecificationListingsForRead,
  type AttentionItem,
  type RecentAttemptCommit,
  type SpecificationListing,
  type SpecificationListingFailure,
} from '@nevo/specflow-engine';
import type { CurrentSpecWorkflow } from '@nevo/specflow-contracts/specs/overview';
import type { TaskOverview } from '@nevo/specflow-contracts/tasks';
import {
  attentionPlacementOf,
  isNonBlockingAttentionCode,
  type ActiveWork,
  type RecentResults,
  type WorkspaceAttention,
  type WorkspaceTaskGroup,
} from '@nevo/specflow-contracts/specs/workspace';

import {
  inspectSpecification,
  TaskSourceUnavailableError,
  type TaskEngine,
} from '../engine/sources';
import type { InspectionBasis } from '../engine/projection';
import {
  isReadable,
  itemTaskIds,
  namedTaskIds,
  namedTaskTitles,
  taskBoardOf,
} from '../presentation/board';
import {
  DEFAULT_DASHBOARD_GROUPING,
  type DashboardGrouping,
} from '../presentation/default-grouping';
import { overviewSummary } from '../presentation/group-tasks';
import {
  ATTEMPT_INTERRUPTED,
  ATTEMPT_OUTCOME_UNKNOWN,
  activeWorksOf,
  openAgentAttemptsOf,
  openOwnerAttemptsOf,
  openSpecificationAttemptOf,
  specificationAttemptAttentionOf,
  type AgentTurnActivity,
  type AgentTurnActivitySource,
} from './active-works';
import {
  createRecentResultCommits,
  workspaceRecentResultsOf,
  type AttemptCommitSource,
} from './recent-results';

/** The shape of the Specification workspace `tasks` section (the Specs feature consumes it). */
export type WorkspaceTasksSection =
  | {
      readonly state: 'available';
      readonly data: {
        readonly groups: WorkspaceTaskGroup[];
        readonly completed: number;
        readonly total: number;
        readonly cancelled: number;
        readonly ended: number;
        readonly onHold: number;
        readonly attention: WorkspaceAttention[];
        readonly overview: TaskOverview;
        readonly activeWorks: ActiveWork[];
        readonly recentResults: RecentResults;
      };
    }
  | {
      readonly state: 'unavailable';
      readonly reason: 'not_implemented' | 'source_unavailable' | 'source_busy' | 'source_recovery';
    };

/** The `tasks` contribution: the section and the preparation state the Tasks imply. */
export interface WorkspaceTasksContribution {
  readonly section: WorkspaceTasksSection;
  /** Absent: the Tasks could not be read, so the Specification source's value stands. */
  readonly preparationState?: 'empty' | 'preparing' | 'prepared';
  /**
   * The items of the attempt rows the Overview's Needs you lists, in its order, that a Specifications
   * list row adds to its workflow's ({@link rowAttemptAttentionOf}). Absent when the Tasks could not
   * be read.
   */
  readonly rowAttempts?: readonly WorkspaceAttention[];
}

/**
 * The items a Specifications list row adds to its workflow's from the attempt rows of the Overview's
 * Needs you, in that order: the Specification's own interrupted or unknown attempt (`own`), then
 * each Task attempt that needs the owner (`works`, the Overview's order): its `attempt-interrupted`
 * or `attempt-outcome-unknown` item, or, for an active attempt whose suspension is held for the
 * owner (#328 S3a, #378), the Engine's `awaiting-confirmation` item of that Task. The list's own
 * listing reads no attempt journal, so it never has that item: the row counts it once. A result
 * waiting for confirmation (the run's own position) is the listing's item already and is not added
 * here. Pure.
 */
export function rowAttemptAttentionOf(input: {
  readonly own: WorkspaceAttention | undefined;
  readonly works: readonly ActiveWork[];
  /** The open agent attempts the works were read from, by Task (their run position). */
  readonly positions: ReadonlyMap<string, 'active' | 'awaiting-confirmation'>;
  /** The section's attention items (the Engine's and the attempts'). */
  readonly attention: readonly WorkspaceAttention[];
}): WorkspaceAttention[] {
  const itemOf = (taskId: string, codes: readonly string[]) =>
    input.attention.find(
      (item) => item.kind === 'task' && item.targetId === taskId && codes.includes(item.code ?? ''),
    );
  const items = input.works.flatMap((work) => {
    if (!work.needsOwner) {
      return [];
    }

    const item =
      work.state === 'awaiting-confirmation'
        ? input.positions.get(work.taskId) === 'active'
          ? itemOf(work.taskId, ['awaiting-confirmation'])
          : undefined
        : itemOf(work.taskId, [ATTEMPT_INTERRUPTED, ATTEMPT_OUTCOME_UNKNOWN]);

    return item ? [item] : [];
  });

  return [...(input.own ? [input.own] : []), ...items];
}

/**
 * One item of the Engine's attention projection as a workspace attention record: its message is
 * the display reason, its code, actor, action and Tasks are passed on for clients with their own
 * copy. A broken Task comes first (`critical`, above a Session waiting for input), as the
 * projection orders it.
 */
export function workspaceAttentionOf(
  item: AttentionItem,
  titles: ReadonlyMap<string, string>,
): WorkspaceAttention {
  const common = {
    reason: item.message,
    code: item.reason,
    ...(item.stepTitle ? { stepTitle: item.stepTitle } : {}),
    actor: item.actor,
    action: item.action,
    ...(item.secondaryAction ? { secondaryAction: item.secondaryAction } : {}),
    ...(item.answer ? { answer: item.answer } : {}),
    ...(item.taskIds ? { taskIds: [...item.taskIds] } : {}),
    ...(item.brokenTaskIds ? { brokenTaskIds: [...item.brokenTaskIds] } : {}),
    ...(item.blocking ? { blocking: item.blocking.map((task) => ({ ...task })) } : {}),
    ...(item.blocks
      ? {
          blocks:
            'taskIds' in item.blocks
              ? { ...item.blocks, taskIds: [...item.blocks.taskIds] }
              : { finish: item.blocks.finish },
        }
      : {}),
    ...(item.findingSignals
      ? {
          findingSignals: item.findingSignals.map((signal) => ({
            ...signal,
            findings: [...signal.findings],
          })),
        }
      : {}),
  };
  // Beside the workflow item of its subject, so it has an id of its own.
  const own = item.reason === 'findings-repeat' ? 'findings' : 'attention';
  if (item.subject.kind === 'task') {
    const { taskId } = item.subject;

    return {
      id: `${item.reason === 'task-broken' ? 'task-broken' : `task-${own}`}.${taskId}`,
      kind: 'task',
      // A broken Task may have no readable title; its id stands in.
      title: titles.get(taskId) ?? taskId,
      targetId: taskId,
      priority: item.reason === 'task-broken' ? 'critical' : 'normal',
      ...common,
    };
  }

  // The Specification's decision item (#328 S2) and its open notes are rows of their own beside the
  // workflow item, and both may be there.
  if (item.notes !== undefined) {
    return {
      id: item.reason === 'notes-open' ? 'specification-notes' : 'specification-decision',
      kind: 'specification',
      title: item.notes[0]?.title ?? 'Specification',
      priority: 'normal',
      ...common,
      notes: item.notes.map((note) => ({ ...note })),
    };
  }

  // So are its note files that do not read back.
  if (item.noteFiles !== undefined) {
    return {
      id: 'specification-note-files',
      kind: 'specification',
      title: 'Specification',
      priority: 'normal',
      ...common,
      noteFiles: item.noteFiles.map((file) => ({ ...file })),
    };
  }

  return {
    id: `specification-${own}`,
    kind: 'specification',
    title: item.stepTitle ?? item.step ?? 'Specification',
    priority: 'normal',
    ...common,
  };
}

/**
 * The workspace `tasks` section (the Overview's Tasks) of one Engine reading (`tasks: 'all'`): the
 * configured grouping with a per-row attention mark, the progress with cancelled and on hold apart,
 * the attention projection, the Overview summary (its Tasks as the Tasks page rows) with Now's
 * explanation when the Specification is stuck, and the newest completed results (with the attempt
 * commits `commits` holds, by attempt id). Pure.
 */
export function workspaceTasksOf(
  basis: Pick<InspectionBasis, 'reading' | 'catalogue'>,
  grouping: DashboardGrouping = DEFAULT_DASHBOARD_GROUPING,
  turns: ReadonlyMap<string, AgentTurnActivity> = new Map(),
  /** The Specification's title and the Turn of its own open agent attempt, when one is read. */
  specification?: { readonly title: string; readonly turn?: AgentTurnActivity },
  commits?: ReadonlyMap<string, RecentAttemptCommit>,
): WorkspaceTasksContribution {
  const board = taskBoardOf(basis, grouping);
  const titles = new Map(
    board.rows.flatMap((row) => (row.title !== undefined ? [[row.id, row.title] as const] : [])),
  );
  // The active works (an agent's or a person's) and the items an interrupted attempt adds: the same
  // reading as the attention.
  const attempts = openAgentAttemptsOf(basis);
  const active = activeWorksOf({
    attempts,
    ownerAttempts: openOwnerAttemptsOf(basis),
    attention: board.attention,
    turns,
  });
  // The Specification's own agent attempt adds its item here, so the Overview and the list row
  // (which reads these items) say the same.
  const own = specificationAttemptAttentionOf({
    specId: basis.reading.inspection.specId,
    specificationTitle: specification?.title ?? basis.reading.inspection.specId,
    attempt: openSpecificationAttemptOf(basis),
    turn: specification?.turn,
    attention: board.attention,
  });
  const named = namedTaskIds(board.attention);
  for (const item of active.attention) {
    named.add(item.targetId!);
  }

  const groups: WorkspaceTaskGroup[] = board.groups.map((group) => ({
    id: group.id,
    name: group.name,
    summary: group.summary,
    collapsed: group.collapsed,
    tasks: group.tasks.map((row) => ({
      id: row.id,
      // A broken Task without a readable title shows its id.
      title: row.title ?? row.id,
      status: row.status,
      ...(isReadable(row) ? { type: row.type, dependsOn: row.dependsOn } : {}),
      ...(named.has(row.id) ? { attention: true } : {}),
    })),
  }));
  const stuck = board.stuck?.map((task) => {
    const title = titles.get(task.taskId);

    return { ...task, ...(title !== undefined ? { title } : {}) };
  });

  const attention = [
    ...board.attention.map((item) => workspaceAttentionOf(item, titles)),
    ...(own ? [own] : []),
    ...active.attention,
  ];

  return {
    section: {
      state: 'available',
      data: {
        groups,
        ...board.progress,
        attention,
        overview: overviewOf(board, stuck),
        activeWorks: active.works,
        recentResults: workspaceRecentResultsOf(basis, commits),
      },
    },
    preparationState: basis.reading.preparation,
    rowAttempts: rowAttemptAttentionOf({
      own,
      works: active.works,
      positions: new Map(attempts.map((entry) => [entry.taskId, entry.position] as const)),
      attention,
    }),
  };
}

/** The Overview summary with the titles of the Tasks its rows' and the attention's facts name. */
function overviewOf(
  board: ReturnType<typeof taskBoardOf>,
  stuck: TaskOverview['stuck'],
): TaskOverview {
  const summary = overviewSummary(board.groups);

  return {
    ...summary,
    ...(stuck ? { stuck } : {}),
    ...namedTaskTitles(
      board.rows,
      summary.rows.flatMap((row) => row.tasks),
      board.attention,
    ),
  };
}

/**
 * Where each active agent attempt's Turn is (agent step execution's reading, one per Task, read
 * in parallel: up to the project's concurrent agents run at once). A Turn that cannot be read is
 * left out, so its attempt reads as working rather than failing the section.
 */
async function turnsOf(
  agentTurns: AgentTurnActivitySource,
  specId: string,
  basis: InspectionBasis,
): Promise<ReadonlyMap<string, AgentTurnActivity>> {
  const active = openAgentAttemptsOf(basis).filter((attempt) => attempt.position === 'active');
  const read = await Promise.all(
    active.map(async (attempt) => {
      const turn = await agentTurns({ kind: 'task', specId, taskId: attempt.taskId }).catch(
        () => undefined,
      );

      return turn ? [[attempt.taskId, turn] as const] : [];
    }),
  );

  return new Map(read.flat());
}

const unavailable: WorkspaceTasksContribution = {
  section: { state: 'unavailable', reason: 'source_unavailable' },
};

/** Another writer holds the project control lock longer than the read waits: a retry soon can succeed. */
const busy: WorkspaceTasksContribution = {
  section: { state: 'unavailable', reason: 'source_busy' },
};

/** The lock is held by a process nothing proves stopped (or is corrupt): only recovery helps. */
const recovery: WorkspaceTasksContribution = {
  section: { state: 'unavailable', reason: 'source_recovery' },
};

/** The attempt commits of a reading's recent results (`createRecentResultCommits`). */
type RecentResultCommits = ReturnType<typeof createRecentResultCommits>;

/**
 * One Engine reading of every Task as the `tasks` contribution; `undefined` when the Specification
 * does not exist. A reading the Engine cannot make throws `TaskSourceUnavailableError`. With
 * `recentCommits`, the recent results' agent items carry their attempt commits (read alongside the
 * Turns; without it, none does).
 */
async function readWorkspaceTasks(
  source: TaskEngine,
  agentTurns: AgentTurnActivitySource | undefined,
  specId: string,
  recentCommits?: RecentResultCommits,
): Promise<WorkspaceTasksContribution | undefined> {
  const basis = await inspectSpecification(source, specId, 'all');
  if (!basis) {
    return undefined;
  }

  const [[turns, turn], commits] = await Promise.all([
    agentTurns
      ? Promise.all([
          turnsOf(agentTurns, specId, basis),
          openSpecificationAttemptOf(basis)
            ? agentTurns({ kind: 'specification', specId }).catch(() => undefined)
            : undefined,
        ])
      : ([undefined, undefined] as const),
    recentCommits?.(specId, basis),
  ]);

  return workspaceTasksOf(
    basis,
    DEFAULT_DASHBOARD_GROUPING,
    turns,
    { title: basis.specificationTitle, ...(turn ? { turn } : {}) },
    commits,
  );
}

/**
 * The `tasks` contribution (a project Runtime's Engine, or the demo's in memory): one Engine
 * reading of every Task. An execution the Engine cannot read now degrades only this section:
 * `source_busy` while another writer holds the control lock, else `source_unavailable`. With
 * `attemptCommits`, the recent results carry their attempt commits (at most
 * `WORKSPACE_RECENT_RESULTS_LIMIT` journal reads per read, committed ones kept per process).
 */
export function createEngineWorkspaceTasks(
  source: TaskEngine,
  agentTurns?: AgentTurnActivitySource,
  attemptCommits?: AttemptCommitSource,
): (specId: string) => Promise<WorkspaceTasksContribution> {
  const recentCommits = attemptCommits ? createRecentResultCommits(attemptCommits) : undefined;

  return async (specId) => {
    try {
      return (await readWorkspaceTasks(source, agentTurns, specId, recentCommits)) ?? unavailable;
    } catch (error) {
      if (error instanceof TaskSourceUnavailableError) {
        return error.retryable ? busy : error.recovery ? recovery : unavailable;
      }

      throw error;
    }
  };
}

/**
 * A Specifications list row's open attempts (dogfood round 5, D9), from the same reading as the
 * workspace `tasks` section: the Requires attention items they add ({@link rowAttemptAttentionOf}:
 * an interrupted or unknown attempt, the Specification's own and its Tasks', and a suspension held
 * for the owner, #378), so they need the owner there as on the Overview, and the Tasks' active
 * works, so the row counts the running Tasks as the Overview's Now does. `undefined` when the
 * Specification does not exist or the control lock is busy or needs recovery (the row's own read
 * says so); any other failure (an attempt journal that cannot be read) throws, so the list logs it
 * and keeps that row with its workflow's facts, the other rows unaffected.
 */
export function createEngineRowAttempts(
  source: TaskEngine,
  agentTurns?: AgentTurnActivitySource,
): (
  specId: string,
) => Promise<{ attention: WorkspaceAttention[]; works: ActiveWork[] } | undefined> {
  return async (specId) => {
    let contribution;
    try {
      contribution = await readWorkspaceTasks(source, agentTurns, specId);
    } catch (error) {
      if (error instanceof TaskSourceUnavailableError && (error.retryable || error.recovery)) {
        return undefined;
      }

      throw error;
    }

    const section = contribution?.section;

    return section?.state === 'available'
      ? { attention: [...(contribution?.rowAttempts ?? [])], works: section.data.activeWorks }
      : undefined;
  };
}

/**
 * The Specs list facts of one Specification's execution (`OverviewExecutionRecord` of the Specs
 * feature): its Task progress, where its workflow run stands, how many attention items it has and
 * the one it leads with (`overviewExecutionOf`: the same record as the Overview's, with the titles
 * of the Tasks it names).
 */
export interface OverviewExecutionFacts {
  readonly progress: { readonly completed: number; readonly total: number };
  readonly workflow: CurrentSpecWorkflow;
  readonly attention: number;
  readonly firstAttention?: {
    readonly first: WorkspaceAttention;
    readonly taskTitles?: Record<string, string>;
  };
}

/** The list facts of one Specification, or why its execution could not be read. */
export type OverviewExecutionRead =
  | ({ readonly kind: 'read' } & OverviewExecutionFacts)
  | { readonly kind: 'unreadable'; readonly reason: SpecificationListingFailure };

export type OverviewExecutionSource = (
  specIds: readonly string[],
) => Promise<ReadonlyMap<string, OverviewExecutionRead>>;

type CurrentStepHandoff = NonNullable<Extract<CurrentSpecWorkflow, { kind: 'step' }>['handoff']>;

/** Where the Specification's run stands, as the Specs list contract carries it. Pure. */
export function overviewWorkflowOf(listing: SpecificationListing): CurrentSpecWorkflow {
  const { standing } = listing;
  if (standing.kind === 'not-started') {
    return {
      kind: 'not-started',
      ...(standing.steps ? { stepCount: standing.steps } : {}),
      ...(standing.firstStep !== undefined ? { firstStep: standing.firstStep } : {}),
    };
  }

  if (standing.kind === 'ended') {
    return {
      kind: 'ended',
      outcome: standing.outcome,
      ...(standing.steps ? { stepCount: standing.steps } : {}),
      ...(standing.abandonedAt !== undefined ? { abandonedAt: standing.abandonedAt } : {}),
    };
  }

  // The list names the hand-off, not what it said: the feedback is the Overview's.
  const given = standing.handoff;
  const handoff: CurrentStepHandoff | undefined =
    given?.kind === 'transition'
      ? (({ feedback: _feedback, ...rest }) => ({
          ...rest,
          from: { ...rest.from },
          artifacts: [...rest.artifacts],
        }))(given)
      : given
        ? { kind: 'return', at: given.at }
        : undefined;

  return {
    kind: 'step',
    state: standing.state,
    ...(standing.step ? { step: { ...standing.step } } : {}),
    ...(standing.attempt ? { attempt: structuredClone(standing.attempt) } : {}),
    ...(handoff ? { handoff } : {}),
    ...(standing.state === 'waiting' ? { tasks: { ...listing.tasks } } : {}),
  };
}

/**
 * The list facts of one listing: its lead attention item as the Overview's record
 * (`workspaceAttentionOf`), with the titles of the Tasks it names. Agent launch settings
 * (`attentionPlacementOf` `launch-dialog`: a missing model or provider) are the agent start
 * dialog's, never the list's attention (owner decision Q2), so they are neither counted nor led
 * with. The lead is the first item the Overview shows as Needs you (a blocking one before a decision
 * item), else the first counted. Pure.
 */
export function overviewExecutionOf(listing: SpecificationListing): OverviewExecutionFacts {
  const counted = listing.attention.filter(
    (item) => attentionPlacementOf({ code: item.reason }) !== 'launch-dialog',
  );
  // A decision item (#328 S2) blocks no way forward: a blocking item leads before it.
  const needsYou = counted.filter(
    (item) => attentionPlacementOf({ code: item.reason }) === 'needs-you',
  );
  const first =
    needsYou.find((item) => !isNonBlockingAttentionCode(item.reason)) ?? needsYou[0] ?? counted[0];
  const titles = listing.taskTitles;
  const named = first
    ? [...(first.subject.kind === 'task' ? [first.subject.taskId] : []), ...itemTaskIds(first)]
    : [];
  const taskTitles = Object.fromEntries(
    named.flatMap((taskId) => {
      const title = titles.get(taskId);

      return title === undefined ? [] : [[taskId, title] as const];
    }),
  );

  return {
    progress: { completed: listing.progress.completed, total: listing.progress.total },
    workflow: overviewWorkflowOf(listing),
    attention: counted.length,
    ...(first
      ? {
          firstAttention: {
            first: workspaceAttentionOf(first, titles),
            ...(Object.keys(taskTitles).length > 0 ? { taskTitles } : {}),
          },
        }
      : {}),
  };
}

/** Where an unexpected list read failure is reported (the Runtime's logger). */
export interface OverviewExecutionLog {
  warn(details: object, message: string): void;
  error(details: object, message: string): void;
}

/**
 * The Specs list facts of the listed Specifications, ONE Engine read of all of them
 * (`readSpecificationListings`: one short project control lock section per Specification, the
 * Overview's rules without its action projections, no Git): the definitions are loaded once. One
 * whose execution cannot be read says why (`unreadable`), never a guessed position or count; the
 * other rows are unaffected. A file that cannot be read is logged as a warning, an unexpected
 * failure as an error, each with the Specification and the error.
 */
export function createEngineOverviewExecution(
  source: TaskEngine,
  log?: OverviewExecutionLog,
): OverviewExecutionSource {
  return async (specIds) => {
    const facts = new Map<string, OverviewExecutionRead>();
    if (specIds.length === 0) {
      return facts;
    }

    const all = (reason: SpecificationListingFailure, error: unknown) => {
      report(log, reason, error, specIds);

      return new Map(specIds.map((specId) => [specId, { kind: 'unreadable', reason } as const]));
    };

    let workflow;
    try {
      workflow = await source.openWorkflow();
    } catch (error) {
      return all(listingFailureOf(error), error);
    }

    let listings;
    try {
      listings = await readSpecificationListingsForRead(workflow, specIds);
    } catch (error) {
      return all(listingFailureOf(error), error);
    }

    for (const specId of specIds) {
      const read = listings.get(specId);
      if (read?.kind === 'read') {
        facts.set(specId, { kind: 'read', ...overviewExecutionOf(read.listing) });
      } else {
        const reason = read?.reason ?? 'unexpected';
        report(log, reason, read?.error, [specId]);
        facts.set(specId, { kind: 'unreadable', reason });
      }
    }

    return facts;
  };
}

function report(
  log: OverviewExecutionLog | undefined,
  reason: SpecificationListingFailure,
  error: unknown,
  specIds: readonly string[],
) {
  if (reason === 'unexpected') {
    log?.error({ err: error, specIds }, 'The workflow of a listed Specification could not be read');
  } else if (reason === 'filesystem') {
    log?.warn(
      { err: error, specIds },
      'The workflow files of a listed Specification could not be read',
    );
  }
}
