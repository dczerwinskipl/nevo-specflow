/**
 * Update a Specification branch from its integration branch (#264): the durable record of one
 * update and its state machine. Pure model: the journal, the stages, their facts and the limits. No
 * I/O.
 *
 * The Engine merges the integration branch (the remote's as of the last fetch, else the local one,
 * ADR 0044) into the branch of the Specification's checkout (`git merge --no-ff --no-commit`), in
 * that checkout, and concludes the merge itself. With `from: 'upstream'` it merges the branch's own
 * counterpart on the remote instead. An update fetches, pushes and rebases nothing.
 */
import type { ExecutorIdentity } from '../../project/process/executor-identity';
import type { PayloadEvidence } from '../durable/payload-store';
import type { IntegrationBranch } from '../integration-branch';

/** What happens to work of a merged change request that the integration branch no longer has. */
export type TakenBackChoice = 'keep' | 'remove';

/** The only journal format this Engine writes and interprets. */
export const BRANCH_UPDATE_JOURNAL_VERSION = 1;
/** Directory of the journals below the Project state root; `settled/` and `<id>.payload/` sit in it. */
export const BRANCH_UPDATE_RELATIVE_DIR = 'engine/operations/branch-update';

const KIB = 1024;
/** Largest journal file: ids, counts and hashes; the conflict set and the included paths are payload. */
export const BRANCH_UPDATE_JOURNAL_MAX_BYTES = 64 * KIB;
/** A listing reads at most this many names of the directory. */
export const BRANCH_UPDATE_LISTING_MAX_FILES = 1000;
/** A settled journal replays an `operationId` for this long, then it is swept. */
export const BRANCH_UPDATE_SETTLED_RETENTION_MS = 7 * 24 * 60 * 60 * 1000;
/** Most conflicted paths one update pins. More refuse the merge before it is pinned (recovery). */
export const BRANCH_UPDATE_MAX_CONFLICTS = 20_000;
/** Most paths the owner includes explicitly in one Continue. */
export const BRANCH_UPDATE_MAX_INCLUDED = 1000;
/** Most resolver Sessions one update records (each new choice of a Session is one). */
export const BRANCH_UPDATE_MAX_RESOLVERS = 32;
/** Most distinct agents (provider and model) one resolver Session records. */
export const BRANCH_UPDATE_MAX_RESOLVER_AGENTS = 16;
/** Most merged change requests one update records; the host process reads fewer of a branch. */
export const BRANCH_UPDATE_MAX_MERGED = 100;
/** Largest payload file (the conflict set of the most conflicts, the included paths). */
export const BRANCH_UPDATE_PAYLOAD_MAX_BYTES = 16 * 1024 * KIB;

/**
 *   reserved --> merge-initiated --> merged-clean --> commit-initiated --> completed
 *                      |                                ^      |
 *                      +--> conflicts --> staging ------+      +--> conflicts (refused before Git ran)
 *                               |            |
 *                               |            +--> conflicts (staging refused or interrupted)
 *                               +--> abort-initiated --> aborted
 *
 * `staging` is Continue's exclusive claim, published before it stages anything: no resolver Turn
 * is admitted any more (only `conflicts` admits one), and another process sees the update busy. A
 * crash while staging goes back to `conflicts`, where the owner reviews again.
 *
 * Every stage before a settled one may also end in `recovery-required` (the Git evidence is not
 * the one the stage expects), `completed` with outcome `concluded-outside` (someone committed the
 * merge with plain Git) or `aborted` (`aborted-outside`: someone aborted it; `not-started`: the
 * merge never ran). `recovery-required` goes back to `conflicts` once a recheck finds Git's own
 * merge state again, or settles from the evidence, or is released by the owner.
 */
export const BRANCH_UPDATE_STAGES = [
  'reserved',
  'merge-initiated',
  'merged-clean',
  'conflicts',
  'staging',
  'commit-initiated',
  'abort-initiated',
  'completed',
  'aborted',
  'recovery-required',
] as const;
export type BranchUpdateStage = (typeof BRANCH_UPDATE_STAGES)[number];

export const BRANCH_UPDATE_TRANSITIONS = {
  reserved: ['merge-initiated', 'aborted', 'recovery-required'],
  'merge-initiated': ['conflicts', 'merged-clean', 'completed', 'aborted', 'recovery-required'],
  'merged-clean': ['commit-initiated', 'conflicts', 'completed', 'aborted', 'recovery-required'],
  // `conflicts` to itself: a resolver Session or a resolver agent is recorded.
  conflicts: [
    'conflicts',
    'staging',
    'abort-initiated',
    'completed',
    'aborted',
    'recovery-required',
  ],
  staging: ['commit-initiated', 'conflicts', 'completed', 'aborted', 'recovery-required'],
  'commit-initiated': ['completed', 'conflicts', 'recovery-required'],
  // `abort-initiated` back to `conflicts`: Git refused the abort; HEAD and MERGE_HEAD are as before.
  'abort-initiated': ['aborted', 'conflicts', 'recovery-required'],
  completed: [],
  aborted: [],
  'recovery-required': ['conflicts', 'completed', 'aborted', 'recovery-required'],
} as const satisfies Record<BranchUpdateStage, readonly BranchUpdateStage[]>;

export function canTransitionBranchUpdate(from: BranchUpdateStage, to: BranchUpdateStage): boolean {
  return (BRANCH_UPDATE_TRANSITIONS[from] as readonly BranchUpdateStage[]).includes(to);
}

export interface BranchUpdateStageFacts {
  /** The journal holds its claims (the checkout, the branch ref, the Specifications). */
  readonly holdsClaim: boolean;
  /** The Engine is changing Git in this stage: an executor is recorded and recovery decides it. */
  readonly mutating: boolean;
  /** Final: retention may delete the record after the settled window. */
  readonly settled: boolean;
}

export const BRANCH_UPDATE_STAGE_FACTS = {
  reserved: { holdsClaim: true, mutating: true, settled: false },
  'merge-initiated': { holdsClaim: true, mutating: true, settled: false },
  'merged-clean': { holdsClaim: true, mutating: true, settled: false },
  conflicts: { holdsClaim: true, mutating: false, settled: false },
  staging: { holdsClaim: true, mutating: true, settled: false },
  'commit-initiated': { holdsClaim: true, mutating: true, settled: false },
  'abort-initiated': { holdsClaim: true, mutating: true, settled: false },
  completed: { holdsClaim: false, mutating: false, settled: true },
  aborted: { holdsClaim: false, mutating: false, settled: true },
  'recovery-required': { holdsClaim: true, mutating: false, settled: false },
} as const satisfies Record<BranchUpdateStage, BranchUpdateStageFacts>;

export function isBranchUpdateStage(value: unknown): value is BranchUpdateStage {
  return typeof value === 'string' && (BRANCH_UPDATE_STAGES as readonly string[]).includes(value);
}

/**
 * How a `completed` update ended: `merged` (the Engine's merge commit), `concluded-outside` (a
 * merge commit of HEAD and the merged commit that the Engine did not make).
 */
export const BRANCH_UPDATE_COMPLETED_OUTCOMES = ['merged', 'concluded-outside'] as const;
/**
 * How an `aborted` update ended: `aborted` (the Engine's abort), `aborted-outside` (the merge state
 * is gone and the checkout is back at HEAD without the Engine), `not-started` (the merge never ran),
 * `released` (the owner released a `recovery-required` operation; SpecFlow stopped tracking it).
 */
export const BRANCH_UPDATE_ABORTED_OUTCOMES = [
  'aborted',
  'aborted-outside',
  'not-started',
  'released',
] as const;
export type BranchUpdateOutcome =
  | (typeof BRANCH_UPDATE_COMPLETED_OUTCOMES)[number]
  | (typeof BRANCH_UPDATE_ABORTED_OUTCOMES)[number];

/**
 * What Git left in a conflicted path, from its unmerged index stages (`git status` XY):
 * `content` (both changed it, or both added it: UU, AA), `binary` (the same, but the file is not
 * text: no conflict markers can tell its state), `delete-modify` (one side deleted it: UD, DU),
 * `rename` (a rename on one or both sides: AU, UA, DD).
 */
export const CONFLICT_KINDS = ['content', 'binary', 'delete-modify', 'rename'] as const;
export type ConflictKind = (typeof CONFLICT_KINDS)[number];

export interface ConflictEntry {
  readonly path: string;
  readonly kind: ConflictKind;
  /** The path it was renamed from on one side, where Git's rename detection names one source. */
  readonly from?: string;
}

/**
 * A path of the pinned conflict set with the SHA-256 of its working file when it was pinned (`null`:
 * absent then). Any difference since, a deletion included, is a resolution edit Abort would discard.
 */
export interface PinnedConflict extends ConflictEntry {
  readonly pinned: string | null;
}

/** What an update merges: the integration branch, or the branch of the same name on the remote. */
export type BranchUpdateFrom = 'integration' | 'upstream';

/** Where the merged branch comes from: an integration branch as it is named, or `upstream`. */
export type IntegrationSource = IntegrationBranch['source'] | 'upstream';

/** What is merged: Git's own merge base, or the start commit of the Specification (the bridge). */
export type BranchUpdateBase = 'git' | 'start-point';

/** An agent a resolver Session ran a Turn with, recorded when the Turn ran (never read back later). */
export interface ResolverAgent {
  readonly provider: string;
  readonly model?: string;
}

/** A Session the owner chose to resolve the conflicts, with every agent its Turns ran. */
export interface ResolverRecord {
  readonly sessionId: string;
  readonly recordedAt: string;
  readonly agents: readonly ResolverAgent[];
  /** The Session's latest Turn admitted on this update: its outcome says why the agent stopped. */
  readonly turnId?: string;
}

/** Pinned at `reserved`: what the update is, and the facts it was admitted on. */
export interface BranchUpdatePlan {
  /** The Specification the owner asked for. */
  readonly specId: string;
  /** Every Specification bound to the checkout (sorted), the asking one included. */
  readonly occupants: readonly string[];
  readonly workspaceId: string;
  readonly root: string;
  readonly instanceId?: string;
  /** The checkout is the primary one (Project Home). */
  readonly primary: boolean;
  /** The branch of the checkout (HEAD attached to it). */
  readonly branch: string;
  /** HEAD H when the update was admitted: the first parent of the merge commit. */
  readonly head: string;
  readonly integration: {
    readonly branch: string;
    readonly source: IntegrationSource;
    /** The remote T was read from; absent: the local branch. */
    readonly remote?: string;
    /** The tip T of the merged branch, pinned. */
    readonly commit: string;
  };
  readonly base: BranchUpdateBase;
  /**
   * The bridge commit X, merged in place of T, and the commit both sides are compared with.
   * `start-point`: the tree of T with the parents T and F, the start commit. Else when Git's own merge
   * of T would be wrong after a merged change request: see `MergedUpdate`. Without `merged` it is only
   * T with the records of the checkout left out.
   */
  readonly bridge?: { readonly commit: string; readonly startCommit: string };
  /** The merged change requests the update took into account (ADR 0048), oldest first. */
  readonly merged?: {
    readonly changes: readonly { readonly headCommit: string; readonly mergeCommit: string }[];
    /** Their work the integration branch no longer has, and what the owner decided about it. */
    readonly takenBack?: TakenBackChoice;
  };
  /** What `git merge` merges (T', the second parent): X with a `bridge`, else T. */
  readonly mergeCommit: string;
  readonly configRevision: string;
  readonly registryRevision: number;
  /**
   * A random value inside the review fingerprint, so that nobody can test guesses of a file's content
   * against it. It never leaves the journal. Absent in one of an older version.
   */
  readonly reviewKey?: string;
}

/** Facts a `recovery-required` record keeps for the owner: what Git showed when it was judged. */
export interface BranchUpdateRecoveryFacts {
  readonly head?: string;
  readonly branch?: string;
  readonly mergeHead?: string;
  readonly unmerged: number;
  readonly indexLocked: boolean;
  readonly otherOperation?: string;
}

/**
 * The durable record of one update (`engine/operations/branch-update/<operationId>.json`). The
 * conflict set C and the paths included at Continue are payload files (hash-addressed, proven on
 * every read).
 */
export interface BranchUpdateJournal {
  readonly version: typeof BRANCH_UPDATE_JOURNAL_VERSION;
  readonly projectId: string;
  readonly operationId: string;
  readonly stage: BranchUpdateStage;
  readonly plan: BranchUpdatePlan;
  /** Every resolver Session chosen, in order; the last is the current one. */
  readonly resolvers: readonly ResolverRecord[];
  readonly createdAt: string;
  readonly updatedAt: string;
  /** The process that runs a mutating stage. */
  readonly executor?: ExecutorIdentity;
  /** From `conflicts` (or `merged-clean`): the pinned conflict set C, and how many paths it holds. */
  readonly conflicts?: PayloadEvidence & { readonly count: number };
  /**
   * From `conflicts` (or `merged-clean`): the tree of the index's resolved entries right after the
   * merge (C left out). Continue refuses a change of the index outside C against it.
   */
  readonly mergedIndexTree?: string;
  /**
   * From the owner's Continue on: the conflicts they accepted as Git left them, with the working
   * file's hash then (`null`: deleted). Kept when the update goes back to `conflicts` (a refused or
   * interrupted Continue already staged them), so the merge commit still records the acceptance
   * while the file is unchanged.
   */
  readonly kept?: PayloadEvidence & { readonly count: number };
  /**
   * `commit-initiated`: the tree the merge commit takes, the paths the owner included, and the
   * conflicts the owner accepted as Git left them (no marker can show them resolved).
   */
  readonly commit?: {
    readonly tree: string;
    readonly included?: PayloadEvidence & { readonly count: number };
    readonly accepted?: PayloadEvidence & { readonly count: number };
  };
  readonly outcome?: BranchUpdateOutcome;
  /** `completed`: the merge commit. */
  readonly sha?: string;
  /** Open kebab-case: why recovery is required, or why a stage was left. */
  readonly reason?: string;
  /** `recovery-required`: what Git showed. */
  readonly facts?: BranchUpdateRecoveryFacts;
  readonly settledAt?: string;
}

/**
 * The resources an update claims: its checkout and branch exclusively, and its Specifications. No
 * `workspaceId`: SpecFlow does not know the checkout, or there is none.
 */
export function resourcesForBranchUpdate(
  plan: Pick<BranchUpdatePlan, 'branch' | 'occupants'> &
    Partial<Pick<BranchUpdatePlan, 'workspaceId'>>,
): readonly string[] {
  return [
    ...(plan.workspaceId !== undefined ? ['checkout:' + plan.workspaceId] : []),
    'ref:refs/heads/' + plan.branch.toLowerCase(),
    ...plan.occupants.map((specId) => 'spec:' + specId),
  ].sort();
}

/** The current resolver Session (the last chosen), if any. */
export function currentResolver(
  journal: Pick<BranchUpdateJournal, 'resolvers'>,
): ResolverRecord | undefined {
  return journal.resolvers.at(-1);
}

export type BranchUpdateErrorCode =
  /** The request is malformed. */
  | 'BRANCH_UPDATE_INVALID'
  /** Git is off for the project. */
  | 'BRANCH_UPDATE_GIT_OFF'
  /** The Specification or its checkout cannot be used; nothing was changed. */
  | 'BRANCH_UPDATE_UNAVAILABLE'
  /** The preconditions do not hold; `blockers` says what, why and what to do. */
  | 'BRANCH_UPDATE_BLOCKED'
  /** HEAD, the integration tip or the checkout changed since the preview. */
  | 'BRANCH_UPDATE_STALE'
  /** The preview names consequences or a start-point assumption the request did not confirm. */
  | 'BRANCH_UPDATE_CONFIRMATION_REQUIRED'
  /** Continue refused; `continueBlocked` says why. */
  | 'BRANCH_UPDATE_CONTINUE_BLOCKED'
  /** Abort refused; `reason` says why. */
  | 'BRANCH_UPDATE_ABORT_BLOCKED'
  /** No such operation, or it is not in a stage the request applies to. */
  | 'BRANCH_UPDATE_NOT_FOUND'
  | 'BRANCH_UPDATE_STATE_INVALID'
  /** The operation needs the owner's recovery (`recovery-required`). */
  | 'BRANCH_UPDATE_RECOVERY_REQUIRED'
  /** Another process is running the operation. */
  | 'BRANCH_UPDATE_BUSY'
  | 'BRANCH_UPDATE_JOURNAL_CORRUPT';

export class BranchUpdateError extends Error {
  readonly code: BranchUpdateErrorCode;
  readonly details: Readonly<Record<string, unknown>>;

  constructor(
    code: BranchUpdateErrorCode,
    message: string,
    details: Readonly<Record<string, unknown>> = {},
  ) {
    super(message);
    this.name = 'BranchUpdateError';
    this.code = code;
    this.details = details;
  }
}

export function branchUpdateError(
  code: BranchUpdateErrorCode,
  message: string,
  details?: Readonly<Record<string, unknown>>,
): BranchUpdateError {
  return new BranchUpdateError(code, message, details);
}
