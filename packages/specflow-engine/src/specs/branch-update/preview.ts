/**
 * The status and preview of a branch update (#264, ADR 0038 D2): a read, rechecked at the
 * reservation. Every precondition that does not hold is a blocker with what, why and what to do;
 * every consequence the owner has to confirm is named; the preview carries a fingerprint so a stale
 * one is refused at the reservation.
 */
import { randomUUID } from 'node:crypto';

import type { SpecFlowEngine } from '../../application';
import { canonicalJson } from '@nevo/workflow';
import type { WorkflowRun } from '../../workflow/state/model';
import type { ExecutionSnapshot } from '../../workflow/state/store';
import { engineExecutionStore } from '../../workflow/composition';
import { withScratchObjects } from '../../git/scratch-objects';
import { discoverSpecifications } from '../discovery';
import { engineCommitRefusal } from '../../version-control/commits/branch-patterns';
import { filesystemAgentAttemptJournal } from '../../workflow/agent/journal/store';
import { listLocated } from '../../workflow/agent/work-snapshot/located';
import { assertSharedResourcesAvailable } from '../coordination/resources';
import {
  readableAttemptCommitHolds,
  UNREADABLE_ATTEMPT_ADVICE,
} from '../documents/attempt-commit-hold';
import { DocumentError } from '../document-rules/errors';
import { isPendingStage } from '../documents/changes/journal/stages';
import { listDocumentChangeJournals } from '../documents/write/journal-store';
import { readJournalPlanPaths } from '../documents/reads/commit-reader';
import { SharedResourceError, type ClaimHolder } from '../durable/claims';
import { CloseOperationError, type CloseRepositoryBlocker } from '../lifecycle/model';
import { inspectCleanGitWorkspace } from '../lifecycle/preflight';
import {
  waitingAttemptCommits,
  type ReadableAttemptCommitHolds,
  type WaitingAttemptCommit,
} from '../uncommitted/attempts';
import { sha256Hex } from '../../hash';
import {
  isWithoutHead,
  readMergedChanges,
  readUpstream,
  type MergedChanges,
  type MergedFacts,
  type UpstreamChanges,
} from './merged-changes';
import {
  aheadBehind,
  currentBranch,
  changedPathStatuses,
  changedPaths,
  findCreateCommit,
  isAncestor,
  mergeBase,
  resolveCommit,
  statusEntries,
} from './git';
import { integrationName, integrationTip, resolveIntegrationBranch } from '../integration-branch';
import { findRemoteBranch, readProjectRemote } from '../../version-control/remote/branches';
import type { BranchUpdateFrom, IntegrationSource } from './model';
import { createdForOf } from './created-for';
import { decideStartPoint, type StartPointVerdict } from './start-point';
import {
  attachedBranchOf,
  headOf,
  recordDirectoriesOf,
  resolveBranchUpdateTarget,
  resourcesOf,
  type BranchTarget,
  type BranchUpdateTarget,
} from './target';

/** How many paths of a list a status names (the count is always whole). */
export const BRANCH_UPDATE_PATHS_NAMED = 200;

export type BranchUpdateBlockerKind =
  | 'integration-target-missing'
  | 'integration-branch-not-found'
  | 'not-on-remote'
  | 'on-integration-branch'
  | 'branch-detached'
  | 'git-operation-in-progress'
  | 'uncommitted-changes'
  | 'agent-turn'
  | 'operation-in-progress'
  | 'attempt-waiting'
  | 'attempt-records-unreadable'
  | 'branch-protected'
  | 'push-target-differs'
  /** Of a branch by its name: why SpecFlow does not write to it, or not to its files. */
  | 'branch-name-refused'
  | 'specification-branch'
  | 'specifications-unknown'
  | 'worktree-missing'
  | 'worktree-unmanaged'
  /** Of an update by the name, which merges without a checkout: Git could give another result there. */
  | 'git-too-old'
  | 'merge-settings'
  | 'spec-records-changed'
  | 'document-commits-failed';

/** A precondition that does not hold: what it is, why it stops the update, what to do. */
export interface BranchUpdateBlocker {
  readonly kind: BranchUpdateBlockerKind;
  readonly summary: string;
  readonly reason: string;
  readonly remedy: string;
  /** `integration-target-missing`, `uncommitted-changes`: Close's blocker with its details. */
  readonly repository?: CloseRepositoryBlocker;
  /** `integration-branch-not-found`, `not-on-remote`, `on-integration-branch`, `branch-protected`. */
  readonly branch?: string;
  /** `agent-turn`, `operation-in-progress`: what holds the checkout. */
  readonly holder?: ClaimHolder;
  /** `attempt-waiting`: the agent attempts whose commit, set-aside or suspension waits. */
  readonly attempts?: readonly WaitingAttemptCommit[];
  /** `spec-records-changed`: the paths the integration side changed. */
  readonly paths?: readonly string[];
  /** `document-commits-failed`: how many document commits failed or need recovery. */
  readonly count?: number;
  /** `merge-settings`: the names of the settings, without their values. */
  readonly settings?: readonly string[];
}

/** A consequence of the update, named before it. */
export type BranchUpdateConsequence =
  | {
      /** The checkout holds other Specifications: their branch is updated too (S14). */
      readonly kind: 'shared-checkout';
      readonly requiresConfirmation: false;
      readonly summary: string;
      readonly specIds: readonly string[];
    }
  | {
      /**
       * Set-aside or discarded agent work whose files the incoming side changes (ADR 0038 D2): its Restore
       * would be refused after the update (ADR 0037 §8 tiers A and B).
       */
      readonly kind: 'secured-work-restore';
      readonly requiresConfirmation: true;
      readonly summary: string;
      readonly work: readonly {
        readonly specId: string;
        readonly ref: string;
        readonly attemptId: string;
        readonly disposition: 'set-aside' | 'discard';
        readonly step: string;
        readonly stepTitle: string;
        readonly paths: readonly string[];
      }[];
    }
  | {
      /**
       * The checkout is Project Home (ADR 0038 D2): the incoming side changes `.nevo/`. A changed
       * workflow definition is used by the runs that start afterwards; only `pinnedRuns` stop.
       */
      readonly kind: 'project-home';
      readonly requiresConfirmation: true;
      readonly summary: string;
      readonly paths: readonly string[];
      readonly count: number;
      readonly definitionsChanged: boolean;
      /**
       * The open runs that started before runs carried their definition (ADR 0041) and whose
       * workflow the update changes (`.nevo/definitions/workflow/<id>.yaml`): each stops with
       * `definition-changed`. Every other run continues on the definition it carries. Absent when no
       * workflow definition changes.
       */
      readonly pinnedRuns?: readonly PinnedRun[];
    }
  | {
      /**
       * Saved document changes of this checkout wait for their commit (the document queue): their
       * files are in the checkout, uncommitted. The update commits them first (the queue's own
       * flush), then checks the checkout again; the status read never commits.
       */
      readonly kind: 'documents-pending';
      readonly requiresConfirmation: false;
      readonly summary: string;
      readonly count: number;
    };

/** An open workflow run of a Specification or a Task, pinned to a workflow the update changes. */
export interface PinnedRun {
  readonly specId: string;
  readonly taskId?: string;
  readonly workflowId: string;
  /** Where the run is: `not-started`, `active`, `ready`, `awaiting-confirmation`. */
  readonly state: string;
  readonly step?: string;
}

/** Paths changed on both sides since a base. */
export interface BothSides {
  readonly count: number;
  readonly paths: readonly string[];
}

/**
 * A file of the start commit's own work whose integration-branch version the update from the start
 * point takes (ADR 0038 D11): `change` is what the integration branch has against F (`A`, `M`,
 * `D`, `T`); `alsoChangedOnBranch`: the branch changed it after F too, so it conflicts instead of
 * being taken silently. The diff is `git diff <startCommit> <integration commit> -- <path>`.
 */
export interface SkippedFile {
  readonly path: string;
  readonly change: string;
  readonly alsoChangedOnBranch: boolean;
  /**
   * The integration branch never changed the path since the branch's merge base: its version is
   * the one from before the start commit's work, so that work on the path is certainly lost (the
   * squash did not carry it).
   */
  readonly integrationUnchanged: boolean;
}

/** The merged change requests an update takes into account (ADR 0048). */
export interface MergedPreview {
  /** As the host names them, oldest first. */
  readonly references: readonly string[];
  /**
   * Files in which the integration branch wrote something else in place of their work. Its version
   * comes in unless the branch changed the same place since.
   */
  readonly rewritten?: { readonly count: number; readonly paths: readonly string[] };
  /**
   * The integration branch no longer has all of their work: the update asks whether the branch
   * keeps it. The rest of the preview is then the one of `keep`, or of `remove` when it cannot.
   */
  readonly takenBack?: {
    readonly references: readonly string[];
    readonly count: number;
    readonly paths: readonly string[];
    /** `false`: the integration branch changed the same places since, so it cannot be put back. */
    readonly canKeep: boolean;
    readonly remove: {
      readonly bothSides: BothSides;
      readonly consequences: readonly BranchUpdateConsequence[];
    };
  };
}

export type BranchUpdateStartPoint =
  | Exclude<StartPointVerdict, { readonly status: 'available' }>
  | {
      readonly status: 'available';
      readonly startCommit: string;
      /** The branch the linked workspace was created from, when Create recorded it. */
      readonly startedFrom?: string;
      /**
       * The local integration branch has the start commit and the remote's does not: it may be work
       * that was never pushed, not work the integration branch has under another commit.
       */
      readonly inLocalIntegration?: true;
      readonly bothSides: BothSides;
      /** Every file whose integration-branch version wins (the full set, never cut). */
      readonly skipped: readonly SkippedFile[];
      readonly specRecordsChanged: readonly string[];
      readonly consequences: readonly BranchUpdateConsequence[];
    };

/** The branch an update merges. */
export interface MergedBranch {
  readonly branch: string;
  readonly source: IntegrationSource;
  /** The remote the tip was read from; absent: the local branch. */
  readonly remote?: string;
  /** Absent when neither the remote nor this repository has the branch. */
  readonly commit?: string;
}

/** What the status read knows of the branch and its integration branch. */
export interface BranchUpdatePreview {
  readonly specId: string;
  readonly workspaceId: string;
  readonly checkout: 'primary' | 'linked';
  readonly branch?: string;
  readonly head?: string;
  /** What the update merges: the integration branch, or the remote's counterpart (`upstream`). */
  readonly integration?: MergedBranch;
  readonly relation?: {
    readonly ahead: number;
    readonly behind: number;
    /** The integration tip is in HEAD's history: nothing to do. */
    readonly upToDate: boolean;
    readonly mergeBase?: string;
    readonly bothSides: BothSides;
  };
  /** Absent with `merged`. */
  readonly startPoint?: BranchUpdateStartPoint;
  readonly merged?: MergedPreview;
  /**
   * The host never said whether the branch was merged, or the branch may have merged work in commits
   * that were rewritten since: the update works from Git alone, so it can lose work that was reverted
   * after a merge, or merge squashed work again. With `merged`: only for the ones it does not name.
   */
  readonly mergedUnknown?: true;
  /**
   * With `from: 'upstream'`: this branch was at the remote's commit before, and a rebase, an amended
   * commit or a reset took it off. The merge can bring back work that was left out then.
   */
  readonly replacedHere?: true;
  readonly blockers: readonly BranchUpdateBlocker[];
  /** Of the standard update. */
  readonly consequences: readonly BranchUpdateConsequence[];
  /** HEAD, the integration tip, the checkout state and the consequences, hashed. */
  readonly fingerprint: string;
}

const named = <T>(items: readonly T[]): readonly T[] => items.slice(0, BRANCH_UPDATE_PATHS_NAMED);

function bothSidesOf(left: readonly string[], right: readonly string[]): BothSides {
  const other = new Set(right);
  const both = left.filter((path) => other.has(path)).sort();

  return { count: both.length, paths: named(both) };
}

export function blocker(
  kind: BranchUpdateBlockerKind,
  summary: string,
  reason: string,
  remedy: string,
  details: Omit<BranchUpdateBlocker, 'kind' | 'summary' | 'reason' | 'remedy'> = {},
): BranchUpdateBlocker {
  return { kind, summary, reason, remedy, ...details };
}

export const GIT_OPERATION_BLOCKER = blocker(
  'git-operation-in-progress',
  'Another Git operation (a merge, rebase, cherry-pick or revert) is unfinished in this checkout.',
  'An update cannot start on top of another operation.',
  'Finish or abort it with Git, then update.',
);

/** Close's repository blockers of the clean-checkout check, worded for an update. */
function fromCloseBlocker(entry: CloseRepositoryBlocker): BranchUpdateBlocker {
  switch (entry.kind) {
    case 'uncommitted-changes':
      return blocker(
        'uncommitted-changes',
        `${String(entry.count + (entry.attempts ?? []).reduce((sum, a) => sum + a.count, 0))} uncommitted files in this checkout.`,
        'An update merges into the checkout; uncommitted files would mix with the merge or be overwritten.',
        'Commit them from the Commit panel, or stash them yourself, then update.',
        { repository: entry },
      );
    case 'branch-detached':
      return blocker(
        'branch-detached',
        'The checkout is not on a branch (detached HEAD).',
        'Only a branch can be updated: the merge commit needs a branch to land on.',
        'Check out the Specification branch, then update.',
      );
    case 'git-operation-in-progress':
      return GIT_OPERATION_BLOCKER;
    default:
      return blocker(
        'uncommitted-changes',
        'The checkout cannot be updated right now.',
        'Its repository state does not allow it.',
        'Check the checkout with Git, then update.',
        { repository: entry },
      );
  }
}

/** The clean-checkout precondition (reusing Close's check, #259 attempt holds included). */
async function checkoutBlockers(
  engine: SpecFlowEngine,
  target: BranchUpdateTarget,
): Promise<{
  readonly blockers: BranchUpdateBlocker[];
  readonly holds?: ReadableAttemptCommitHolds;
}> {
  let holds: ReadableAttemptCommitHolds;
  try {
    holds = await readableAttemptCommitHolds(engine, target.workspace.workspaceId);
  } catch (error) {
    if (error instanceof DocumentError) {
      return {
        blockers: [
          blocker(
            'attempt-records-unreadable',
            "An agent attempt's record cannot be read.",
            'SpecFlow cannot tell which files agent work in this checkout still holds.',
            UNREADABLE_ATTEMPT_ADVICE,
          ),
        ],
      };
    }

    throw error;
  }

  const blockers: BranchUpdateBlocker[] = [];
  const waiting = waitingAttemptCommits(holds);
  if (waiting.length > 0) {
    blockers.push(
      blocker(
        'attempt-waiting',
        `${String(waiting.length)} agent ${waiting.length === 1 ? 'attempt waits' : 'attempts wait'} for a commit or your decision.`,
        "The agent's work is uncommitted and held for its own commit or suspension; an update would change the ground under it.",
        'Retry the commit (or set-aside, discard) of each attempt, or decide its suspension, then update.',
        { attempts: waiting },
      ),
    );
  }

  try {
    await inspectCleanGitWorkspace(target.workspace, {
      role: 'specification',
      specificationDirectory: target.occupants.find((entry) => entry.specId === target.specId)!
        .directory,
      holds,
    });
  } catch (error) {
    if (error instanceof CloseOperationError && error.repository.length > 0) {
      blockers.push(...error.repository.map(fromCloseBlocker));
    } else {
      throw error;
    }
  }

  return { blockers, holds };
}

/** What `assertAvailable` finds holding the checkout, its branch or its Specifications, if anything. */
export async function claimBlocker(
  assertAvailable: () => Promise<void>,
  action: 'update' | 'push',
): Promise<BranchUpdateBlocker | undefined> {
  try {
    await assertAvailable();

    return undefined;
  } catch (error) {
    if (!(error instanceof SharedResourceError) || error.code !== 'RESOURCE_CONFLICT') {
      throw error;
    }

    const holder = error.holder;
    if (holder?.kind === 'external') {
      return blocker(
        'agent-turn',
        holder.phase === 'unknown'
          ? 'An agent Turn in this checkout ended without a verified outcome.'
          : 'An agent is working in this checkout.',
        error.message,
        holder.phase === 'unknown'
          ? `Open the Session and use Check outcome, then ${action}.`
          : `Wait for the Turn to end, or stop it, then ${action}.`,
        { holder },
      );
    }

    return blocker(
      'operation-in-progress',
      'Another SpecFlow operation holds this checkout.',
      error.message,
      `Let it finish, or recover it, then ${action}.`,
      holder !== undefined ? { holder } : {},
    );
  }
}

/** For a reader of a branch by its name: which Session or operation holds it is of a Specification. */
export const withoutHolder = ({ holder: _, ...rest }: BranchUpdateBlocker): BranchUpdateBlocker =>
  rest;

/** Whether a path is one of the occupants' own records (ADR 0038 D2): SpecFlow never merges them. */
function isRecordOf(target: BranchTarget): (path: string) => boolean {
  const directories = recordDirectoriesOf(target);

  return (path) => directories.some((directory) => path.startsWith(directory + '/'));
}

const specRecordsChanged = (target: BranchUpdateTarget, incoming: readonly string[]): string[] =>
  incoming.filter(isRecordOf(target)).sort();

/** What the update from the integration branch makes of the merged change requests of the branch. */
export const mergedOf = (
  target: BranchTarget,
  head: string,
  { branch, commit }: { readonly branch: string; readonly commit: string },
  merged: MergedFacts,
): Promise<MergedChanges | undefined> =>
  readMergedChanges(target.root, {
    head,
    integration: { branch, commit },
    merged: merged === 'unknown' ? [] : merged,
    isRecord: isRecordOf(target),
    ...nameOf(target),
  });

/** What the update from the branch's counterpart on the remote makes of its commit there. */
export const upstreamOf = (
  target: BranchTarget,
  head: string,
  commit: string,
): Promise<UpstreamChanges | undefined> =>
  readUpstream(target.root, { head, commit, isRecord: isRecordOf(target), ...nameOf(target) });

const nameOf = ({ named }: BranchTarget): { readonly name?: string } =>
  named ? { name: named.name } : {};

/** `consequencesOf`: of merging these paths, for the answer that removes the merged work. */
async function mergedPreviewOf(
  root: string,
  head: string,
  { changes, takenBack, rewritten, update }: MergedChanges,
  consequencesOf: (incoming: readonly string[]) => Promise<readonly BranchUpdateConsequence[]>,
): Promise<MergedPreview> {
  return {
    references: changes.map(({ reference }) => reference),
    ...(rewritten.length > 0
      ? { rewritten: { count: rewritten.length, paths: named(rewritten) } }
      : {}),
    ...(takenBack !== undefined
      ? {
          takenBack: {
            references: takenBack.references,
            count: takenBack.paths.length,
            paths: named(takenBack.paths),
            canKeep: takenBack.keep !== undefined,
            remove: {
              bothSides: bothSidesOf(await changedPaths(root, update.base, head), update.incoming),
              consequences: await consequencesOf(update.incoming),
            },
          },
        }
      : {}),
  };
}

/** The consequences of merging `incoming` (paths the integration side changed since the base). */
async function consequencesOf(
  engine: SpecFlowEngine,
  target: BranchUpdateTarget,
  incoming: readonly string[],
): Promise<BranchUpdateConsequence[]> {
  const consequences: BranchUpdateConsequence[] = [];
  const others = target.occupants
    .map((entry) => entry.specId)
    .filter((specId) => specId !== target.specId);
  if (others.length > 0) {
    consequences.push({
      kind: 'shared-checkout',
      requiresConfirmation: false,
      summary: `This checkout also holds ${String(others.length)} other ${others.length === 1 ? 'Specification' : 'Specifications'}: the update changes their branch too.`,
      specIds: others,
    });
  }

  const changed = new Set(incoming);
  const work: Extract<BranchUpdateConsequence, { kind: 'secured-work-restore' }>['work'][number][] =
    [];
  const journal = filesystemAgentAttemptJournal(engine.context);
  for (const occupant of target.occupants) {
    for (const entry of await listLocated({ journal }, target.root, occupant.specId)) {
      const paths = entry.manifest.paths
        .map((path) => path.path)
        .filter((path) => changed.has(path))
        .sort();
      if (paths.length > 0) {
        work.push({
          specId: occupant.specId,
          ref: entry.ref,
          attemptId: entry.manifest.attemptId,
          disposition: entry.manifest.disposition,
          step: entry.manifest.step,
          stepTitle: entry.manifest.stepTitle,
          paths: named(paths),
        });
      }
    }
  }

  if (work.length > 0) {
    consequences.push({
      kind: 'secured-work-restore',
      requiresConfirmation: true,
      summary: `The update changes files of ${String(work.length)} set-aside or discarded agent ${work.length === 1 ? 'work' : 'works'}: Restore of it will be refused afterwards (you can still drop it).`,
      work,
    });
  }

  if (target.workspace.kind === 'primary') {
    const home = incoming.filter((path) => path.startsWith('.nevo/')).sort();
    if (home.length > 0) {
      const definitionsChanged = home.some((path) => path.startsWith('.nevo/definitions/'));
      const pinnedRuns = await pinnedRunsOf(engine, changedWorkflows(home));
      consequences.push({
        kind: 'project-home',
        requiresConfirmation: true,
        summary:
          `The update changes Project Home (${String(home.length)} files under .nevo/).` +
          (pinnedRuns !== undefined && pinnedRuns.length > 0
            ? ` ${String(pinnedRuns.length)} open ${pinnedRuns.length === 1 ? 'run does' : 'runs do'} not carry the workflow definition ${pinnedRuns.length === 1 ? 'it' : 'they'} started with and will stop, because the update changes it.`
            : ''),
        paths: named(home),
        count: home.length,
        definitionsChanged,
        ...(pinnedRuns !== undefined ? { pinnedRuns } : {}),
      });
    }
  }

  return consequences;
}

const WORKFLOW_DEFINITION = /^\.nevo\/definitions\/workflow\/([^/]+)\.ya?ml$/u;

/** The workflow ids whose definition file the update changes (the file is named by its id). */
function changedWorkflows(paths: readonly string[]): ReadonlySet<string> {
  return new Set(paths.flatMap((path) => WORKFLOW_DEFINITION.exec(path)?.[1] ?? []));
}

/**
 * The runs of every active Specification of the project the changed `workflows` stop
 * ({@link runsStoppedBy}): Project Home's definitions serve every checkout, so such a run stops
 * wherever it is. A Specification whose records cannot be read is left out (its own reads report
 * it). `undefined` when no workflow changes.
 */
async function pinnedRunsOf(
  engine: SpecFlowEngine,
  workflows: ReadonlySet<string>,
): Promise<readonly PinnedRun[] | undefined> {
  if (workflows.size === 0) {
    return undefined;
  }

  const store = engineExecutionStore(engine, undefined);
  const runs: PinnedRun[] = [];
  for (const found of await discoverSpecifications(engine)) {
    if (found.status !== 'available' || found.specification.location !== 'active') {
      continue;
    }

    const snapshot = await store.read(found.specId).catch(() => undefined);
    if (snapshot) {
      runs.push(...runsStoppedBy(snapshot, workflows));
    }
  }

  return runs;
}

/**
 * The open runs of a Specification pinned to one of the changed `workflows` that do not carry their
 * definition (ADR 0041): the loaded one is the only one they have.
 */
export function runsStoppedBy(
  snapshot: Pick<ExecutionSnapshot, 'specId' | 'specification' | 'runs'>,
  workflows: ReadonlySet<string>,
): readonly PinnedRun[] {
  const { specId } = snapshot;
  const runs: readonly { readonly run: WorkflowRun; readonly taskId?: string }[] = [
    ...(snapshot.specification ? [{ run: snapshot.specification.value.run }] : []),
    ...snapshot.runs.map(({ value }) => ({ run: value.run, taskId: value.taskId })),
  ];

  return runs
    .filter(
      ({ run }) =>
        run.definition === undefined &&
        workflows.has(run.workflow.id) &&
        run.position.state !== 'terminal',
    )
    .map(({ run: { workflow, position }, taskId }) => ({
      specId,
      ...(taskId !== undefined ? { taskId } : {}),
      workflowId: workflow.id,
      state: position.state,
      ...('step' in position ? { step: position.step } : {}),
    }));
}

/** The start-point mode (ADR 0038 D11), with what it would skip. */
async function startPointOf(
  engine: SpecFlowEngine,
  target: BranchUpdateTarget,
  branch: string | undefined,
  head: string,
  integration: MergedBranch & { readonly commit: string },
  mergeBaseOfHead: string | undefined,
): Promise<BranchUpdateStartPoint> {
  const { root } = target;
  const integrationCommit = integration.commit;
  const create = await findCreateCommit(root, target.specId);
  const start = create.start;
  const createdFor = await createdForOf(engine, target.workspace);
  const creationUnrecorded = target.workspace.kind === 'linked' && createdFor.specId === undefined;
  const createdCheckout =
    target.workspace.kind === 'linked' &&
    createdFor.specId === target.specId &&
    target.workspace.branch !== undefined &&
    target.workspace.branch === branch;
  const verdict = decideStartPoint(
    start === undefined
      ? { createdCheckout, creationUnrecorded, createIsRoot: create.create !== undefined }
      : {
          createdCheckout,
          creationUnrecorded,
          startCommit: start,
          startInIntegration: await isAncestor(root, start, integrationCommit),
          ...(mergeBaseOfHead !== undefined ? { mergeBaseOfHead } : {}),
          ...(await mergeBase(root, start, integrationCommit).then((value) =>
            value !== undefined ? { mergeBaseOfStart: value } : {},
          )),
        },
  );
  if (verdict.status !== 'available') {
    return verdict;
  }

  const startCommit = verdict.startCommit;
  // F's own work: what F has that the integration branch does not have by history.
  const ownWork = new Set(await changedPaths(root, mergeBaseOfHead!, startCommit));
  const integrationAgainstStart = await changedPathStatuses(root, startCommit, integrationCommit);
  const branchSinceStart = await changedPaths(root, startCommit, head);
  const onBranch = new Set(branchSinceStart);
  const integrationSinceBase = new Set(
    await changedPaths(root, mergeBaseOfHead!, integrationCommit),
  );
  const skipped = [...integrationAgainstStart]
    .filter(([path]) => ownWork.has(path))
    .map(([path, change]) => ({
      path,
      change,
      alsoChangedOnBranch: onBranch.has(path),
      integrationUnchanged: !integrationSinceBase.has(path),
    }))
    .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  const incoming = [...integrationAgainstStart.keys()];
  const startedFrom = target.workspace.kind === 'linked' ? target.workspace.startedFrom : undefined;

  const local =
    integration.remote === undefined
      ? undefined
      : await integrationTip(root, { branch: integration.branch });

  return {
    status: 'available',
    startCommit,
    ...(startedFrom !== undefined ? { startedFrom } : {}),
    ...(local !== undefined && (await isAncestor(root, startCommit, local))
      ? { inLocalIntegration: true }
      : {}),
    bothSides: bothSidesOf(branchSinceStart, incoming),
    skipped,
    specRecordsChanged: specRecordsChanged(target, incoming),
    consequences: await consequencesOf(engine, target, incoming),
  };
}

/** The integration branch an update merges, and what is wrong with it. */
export async function integrationSource(
  target: BranchTarget,
  branch: string | undefined,
): Promise<{ readonly integration?: MergedBranch; readonly blockers: BranchUpdateBlocker[] }> {
  if ('missing' in target.integration) {
    return {
      blockers: [
        blocker(
          'integration-target-missing',
          target.named
            ? 'No integration branch is set.'
            : 'No integration branch is set for this Specification.',
          'SpecFlow never assumes one: the branch to update from must be configured.',
          'Set git.integrationTargetBranch in the project configuration (the candidates are listed).',
          { repository: target.integration.missing },
        ),
      ],
    };
  }

  const integration = await resolveIntegrationBranch(
    target.root,
    target.integration,
    target.policy,
  );
  const blockers: BranchUpdateBlocker[] = [];
  if (integration.commit === undefined) {
    blockers.push(
      blocker(
        'integration-branch-not-found',
        `There is no branch ${integration.branch}.`,
        'Neither the remote nor this repository has it.',
        'Fetch, or create it locally.',
        { branch: integration.branch },
      ),
    );
  }

  if (branch === integration.branch) {
    blockers.push(
      blocker(
        'on-integration-branch',
        target.named
          ? `${branch} is the integration branch.`
          : `This Specification is on ${branch} itself.`,
        'An update merges the integration branch into another branch.',
        'Pull the integration branch instead.',
        { branch },
      ),
    );
  }

  return { integration, blockers };
}

/** The branch of the same name on the remote as of the last fetch (ADR 0044). */
export async function upstreamSource(
  target: BranchTarget,
  branch: string | undefined,
): Promise<{ readonly integration?: MergedBranch; readonly blockers: BranchUpdateBlocker[] }> {
  if (branch === undefined) {
    // The checkout's own blocker says it.
    return { blockers: [] };
  }

  const { integrationTargetBranch } = target.policy;
  const published = await findRemoteBranch(target.root, branch, integrationTargetBranch);
  if (published === undefined) {
    const remote = await readProjectRemote(target.root, integrationTargetBranch);
    const [summary, remedy] =
      remote === undefined
        ? ['The project has no Git remote.', 'Add a remote with Git.']
        : [`${branch} is not on ${remote.name}.`, 'Push the branch, or fetch.'];

    return {
      blockers: [
        blocker('not-on-remote', summary, 'There is nothing to merge.', remedy, { branch }),
      ],
    };
  }

  const { remote, commit } = published;

  return { integration: { branch, source: 'upstream', remote, commit }, blockers: [] };
}

/** `git.commits` of the project keeps SpecFlow off the branch. */
export function protectionOf(
  { policy }: BranchTarget,
  branch: string,
): readonly BranchUpdateBlocker[] {
  const refusal = engineCommitRefusal(policy.commits, branch);

  return refusal === undefined
    ? []
    : [
        blocker(
          'branch-protected',
          `SpecFlow does not commit on ${branch}.`,
          `The project configuration protects it (git.commits: ${refusal}).`,
          'Update it with Git yourself, or change git.commits.',
          { branch },
        ),
      ];
}

/** What {@link BranchUpdatePreview} says of the two sides. */
export type ShownAgainstMerged = Pick<
  BranchUpdatePreview,
  'relation' | 'merged' | 'mergedUnknown' | 'replacedHere'
>;

/** A branch against the one an update merges. */
export interface BranchAgainstMerged extends ShownAgainstMerged {
  readonly relation: NonNullable<BranchUpdatePreview['relation']>;
  /** The paths the merged side changes. */
  readonly incoming: readonly string[];
  /** Absent: nothing was merged from the branch before, so every record among `incoming` is one. */
  readonly foreignRecords?: readonly string[];
}

export const shownOf = ({
  relation,
  merged,
  mergedUnknown,
  replacedHere,
}: BranchAgainstMerged): ShownAgainstMerged => ({
  relation,
  ...(merged ? { merged } : {}),
  ...(mergedUnknown ? { mergedUnknown } : {}),
  ...(replacedHere ? { replacedHere } : {}),
});

/** Compares the branch at `tip` with the commit an update would merge into it. */
export async function compareWithMerged(
  target: BranchTarget,
  tip: string,
  integration: MergedBranch & { readonly commit: string },
  from: BranchUpdateFrom,
  mergedChanges: MergedFacts,
  consequencesOf: (incoming: readonly string[]) => Promise<readonly BranchUpdateConsequence[]>,
): Promise<BranchAgainstMerged> {
  const { root } = target;
  const { commit } = integration;
  const counts = await aheadBehind(root, tip, commit);
  const mergeBaseOfHead = await mergeBase(root, tip, commit);
  const isBehind = counts.behind > 0;
  const merged =
    from === 'integration' && isBehind
      ? await withScratchObjects(root, () => mergedOf(target, tip, integration, mergedChanges))
      : undefined;
  const upstream =
    from === 'upstream' && isBehind ? await upstreamOf(target, tip, commit) : undefined;
  const mergedUnknown =
    from === 'integration' &&
    isBehind &&
    (mergedChanges === 'unknown' ||
      merged?.unsure === true ||
      (await isWithoutHead(root, tip, integration, mergedChanges)));
  const mode = merged?.takenBack?.keep ?? (merged ?? upstream)?.update;
  const base = mode?.base ?? mergeBaseOfHead;
  const incoming =
    mode?.incoming ?? (base !== undefined ? await changedPaths(root, base, commit) : []);
  const relation = {
    ...counts,
    upToDate: !isBehind,
    ...(mergeBaseOfHead !== undefined ? { mergeBase: mergeBaseOfHead } : {}),
    bothSides:
      base !== undefined
        ? bothSidesOf(await changedPaths(root, base, tip), incoming)
        : { count: 0, paths: [] },
  };
  const foreignRecords = (merged ?? upstream)?.foreignRecords;

  return {
    relation,
    incoming,
    ...(foreignRecords !== undefined ? { foreignRecords } : {}),
    ...(isBehind && merged !== undefined && merged.changes.length > 0
      ? { merged: await mergedPreviewOf(root, tip, merged, consequencesOf) }
      : {}),
    ...(mergedUnknown ? { mergedUnknown } : {}),
    ...(upstream?.replacedHere === true ? { replacedHere: true } : {}),
  };
}

/**
 * The preview of an update of `specId`'s branch, read for the target. No lock, no write (the claim
 * check only lists journals).
 */
export async function previewForTarget(
  engine: SpecFlowEngine,
  target: BranchUpdateTarget,
  from: BranchUpdateFrom,
  mergedChanges: MergedFacts,
): Promise<BranchUpdatePreview> {
  const { root } = target;
  const blockers: BranchUpdateBlocker[] = [];
  const head = await headOf(target);
  const branch = await attachedBranchOf(target);
  const checkout = await checkoutBlockers(engine, target);
  const documents = await documentQueueOf(engine, target.workspace.workspaceId);
  // Documents Nevo commits (or waits for) are never reported as files to commit by hand (as
  // Close's preview): the update commits the queued ones first and checks again. Only their own
  // paths are left out; any other uncommitted file still blocks.
  for (const entry of checkout.blockers) {
    const owned =
      entry.kind === 'uncommitted-changes'
        ? await documentPaths(engine, documents.queued)
        : undefined;
    if (owned === undefined || owned.size === 0) {
      blockers.push(entry);
      continue;
    }

    const others = await uncommittedOutside(root, entry, owned);
    if (others !== undefined) {
      blockers.push(others);
    }
  }

  if (documents.failed > 0) {
    blockers.push(
      blocker(
        'document-commits-failed',
        `${String(documents.failed)} saved document ${documents.failed === 1 ? 'change' : 'changes'} could not be committed.`,
        'Their files are in the checkout, uncommitted; an update would merge on top of them.',
        'Retry or abandon those document commits from the Commit panel, then update.',
        { count: documents.failed },
      ),
    );
  }

  const { integration, blockers: sourceBlockers } =
    from === 'upstream'
      ? await upstreamSource(target, branch)
      : await integrationSource(target, branch);
  blockers.push(...sourceBlockers);

  if (branch !== undefined) {
    blockers.push(...protectionOf(target, branch));
    const resources = resourcesOf(target, branch);
    const claim = await claimBlocker(
      () =>
        assertSharedResourcesAvailable(engine.context, resources, {
          kind: 'branch-update',
          operationId: randomUUID(),
        }),
      'update',
    );
    if (claim?.kind === 'agent-turn') {
      // What is uncommitted meanwhile may be the agent's work: nobody commits it before it ends.
      const files = blockers.findIndex((entry) => entry.kind === 'uncommitted-changes');
      if (files >= 0) {
        blockers.splice(files, 1);
      }
    }

    if (claim !== undefined) {
      blockers.push(claim);
    }
  }

  let compared: BranchAgainstMerged | undefined;
  let startPoint: BranchUpdateStartPoint | undefined;
  let consequences: BranchUpdateConsequence[] = [];
  // While a rebase of the branch stops, HEAD is on the commits the branch is moved to.
  const worked = branch === undefined ? await currentBranch(root) : undefined;
  const tip = worked === undefined ? head : await resolveCommit(root, `refs/heads/${worked}`);
  if (tip !== undefined && integration?.commit !== undefined) {
    const { commit } = integration;
    compared = await compareWithMerged(
      target,
      tip,
      { ...integration, commit },
      from,
      mergedChanges,
      (incoming) => consequencesOf(engine, target, incoming),
    );
    if (!compared.relation.upToDate) {
      const { incoming } = compared;
      const records = compared.foreignRecords ?? specRecordsChanged(target, incoming);
      if (records.length > 0) {
        blockers.push(
          blocker(
            'spec-records-changed',
            `${integrationName(integration)} changed this Specification's own records.`,
            'SpecFlow does not merge its own execution state and documents from another branch.',
            from === 'upstream'
              ? 'Merge with Git.'
              : 'Undo those changes on the integration branch, or merge with Git yourself.',
            { paths: named(records) },
          ),
        );
      }

      consequences = await consequencesOf(engine, target, incoming);
      if (compared.merged === undefined && from === 'integration') {
        startPoint = await startPointOf(
          engine,
          target,
          branch,
          tip,
          { ...integration, commit },
          compared.relation.mergeBase,
        );
      }
    }
  }

  if (documents.pending.length > 0) {
    consequences = [
      {
        kind: 'documents-pending',
        requiresConfirmation: false,
        summary: `${String(documents.pending.length)} saved document ${documents.pending.length === 1 ? 'change is' : 'changes are'} waiting to be committed: the update commits ${documents.pending.length === 1 ? 'it' : 'them'} first.`,
        count: documents.pending.length,
      },
      ...consequences,
    ];
  }

  const preview = {
    specId: target.specId,
    workspaceId: target.workspace.workspaceId,
    checkout: target.workspace.kind,
    ...(branch !== undefined ? { branch } : {}),
    ...(head !== undefined ? { head } : {}),
    ...(integration !== undefined ? { integration } : {}),
    ...(compared !== undefined ? shownOf(compared) : {}),
    ...(startPoint !== undefined ? { startPoint } : {}),
    blockers,
    consequences,
  };

  // The queued operations themselves, not only their count: any change of the queue makes the
  // preview stale.
  return {
    ...preview,
    fingerprint: sha256Hex(canonicalJson({ preview, documents: documents.pending })),
  };
}

/** The document-change journals of the checkout that wait for their commit, or failed. */
type DocumentJournal = Awaited<ReturnType<typeof listDocumentChangeJournals>>[number];

/** The checkout's document queue: the changes waiting for their commit and the failed ones. */
async function documentQueueOf(
  engine: SpecFlowEngine,
  workspaceId: string,
): Promise<{
  readonly pending: readonly string[];
  readonly failed: number;
  /** The pending and failed changes, whose files the update never reports as the owner's. */
  readonly queued: readonly DocumentJournal[];
}> {
  const journals = (await listDocumentChangeJournals(engine.context)).filter(
    (journal) => journal.workspaceId === workspaceId,
  );
  const failed = journals.filter(
    (journal) => journal.stage === 'commit-failed' || journal.stage === 'recovery-required',
  );
  const pending = journals.filter((journal) => isPendingStage(journal.stage));

  return { pending: keys(pending), failed: failed.length, queued: [...pending, ...failed] };
}

/** The paths the queued document changes own; `undefined` when a plan cannot be read. */
async function documentPaths(
  engine: SpecFlowEngine,
  queued: readonly DocumentJournal[],
): Promise<ReadonlySet<string> | undefined> {
  const paths = new Set<string>();
  for (const journal of queued) {
    const planned = await readJournalPlanPaths(engine.context, journal);
    if (planned === undefined) {
      return undefined;
    }

    for (const path of planned) {
      paths.add(path);
    }
  }

  return paths;
}

const keys = (journals: readonly { operationId: string; stage: string }[]): string[] =>
  journals.map((journal) => `${journal.operationId}:${journal.stage}`).sort();

/**
 * The uncommitted-changes blocker without the paths the document queue owns, or `undefined` when
 * only those are uncommitted.
 */
async function uncommittedOutside(
  root: string,
  entry: BranchUpdateBlocker,
  owned: ReadonlySet<string>,
): Promise<BranchUpdateBlocker | undefined> {
  const others = (await statusEntries(root))
    .map((status) => status.path)
    .filter((path) => !owned.has(path));
  const repository = entry.repository;
  const attempts = repository?.kind === 'uncommitted-changes' ? (repository.attempts ?? []) : [];
  if (others.length === 0 && attempts.length === 0) {
    return undefined;
  }

  if (repository?.kind !== 'uncommitted-changes') {
    return entry;
  }

  const attemptPaths = new Set(attempts.flatMap((attempt) => attempt.paths ?? []));
  const count = others.filter((path) => !attemptPaths.has(path)).length;

  return fromCloseBlocker({
    ...repository,
    paths: repository.paths.filter((path) => !owned.has(path.path)),
    count,
    specificationCount: Math.min(repository.specificationCount, count),
  });
}

/** The preview of an update of `specId`'s branch (see {@link previewForTarget}). */
export async function previewBranchUpdate(
  engine: SpecFlowEngine,
  specId: string,
  from: BranchUpdateFrom = 'integration',
  merged: MergedFacts = [],
): Promise<BranchUpdatePreview> {
  return previewForTarget(engine, await resolveBranchUpdateTarget(engine, specId), from, merged);
}
