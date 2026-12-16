import { holdsProjectControlLock } from '../../project/control-lock';
import type { ResolvedProjectHome } from '../../project/home/home';
import type { ExecutorIdentity } from '../../project/process/executor-identity';
import { sha256Hex } from '../../hash';
import {
  OPERATION_ID_PATTERN,
  listJournals,
  listJournalsDetailed,
  publishJournal,
  readJournal,
  readPayload,
  removeExpiredSettledJournals,
  withJournalLock,
  writePayload,
  type JournalKind,
  type PayloadEvidence,
} from '../durable';
import { invalidBranchUpdateJournal, parseBranchUpdateJournal } from './codec';
import { releaseBridge } from './git';
import {
  BRANCH_UPDATE_JOURNAL_MAX_BYTES,
  BRANCH_UPDATE_JOURNAL_VERSION,
  BRANCH_UPDATE_LISTING_MAX_FILES,
  BRANCH_UPDATE_RELATIVE_DIR,
  BRANCH_UPDATE_SETTLED_RETENTION_MS,
  BRANCH_UPDATE_STAGE_FACTS,
  CONFLICT_KINDS,
  BranchUpdateError,
  branchUpdateError,
  canTransitionBranchUpdate,
  type BranchUpdateJournal,
  type BranchUpdateOutcome,
  type BranchUpdateRecoveryFacts,
  type BranchUpdateStage,
  type ConflictEntry,
  type PinnedConflict,
  type ResolverRecord,
} from './model';

/** The branch update journal as one kind of the generic durable core. */
export const BRANCH_UPDATE_JOURNAL_KIND: JournalKind<BranchUpdateJournal> = {
  name: 'branch-update',
  label: 'Branch update',
  relativeDir: BRANCH_UPDATE_RELATIVE_DIR,
  version: BRANCH_UPDATE_JOURNAL_VERSION,
  maxBytes: BRANCH_UPDATE_JOURNAL_MAX_BYTES,
  listingMaxFiles: BRANCH_UPDATE_LISTING_MAX_FILES,
  parse: parseBranchUpdateJournal,
  isSettled: (journal) => BRANCH_UPDATE_STAGE_FACTS[journal.stage].settled,
  errors: {
    invalid: invalidBranchUpdateJournal,
    unsupported: invalidBranchUpdateJournal,
    invalidOperationId: () =>
      branchUpdateError('BRANCH_UPDATE_INVALID', 'A UUID operationId is required.'),
    payloadUnprovable: (message) => branchUpdateError('BRANCH_UPDATE_JOURNAL_CORRUPT', message),
  },
};

/** Runs `action` under the Project Home control lock with the journal directory chain verified. */
export function withBranchUpdateLock<T>(
  context: ResolvedProjectHome,
  action: () => Promise<T>,
): Promise<T> {
  return withJournalLock(context, BRANCH_UPDATE_JOURNAL_KIND, action);
}

/**
 * Every journal of the directory: the open ones, and the settled ones until retention removes them
 * (they replay an `operationId`). Settled records stay in place, like Create's.
 */
export function listBranchUpdateJournals(
  context: ResolvedProjectHome,
): Promise<readonly BranchUpdateJournal[]> {
  return listJournals(context, BRANCH_UPDATE_JOURNAL_KIND);
}

/** The journals, and apart the operation ids of journal files this Engine cannot interpret. */
export async function listBranchUpdateJournalsDetailed(context: ResolvedProjectHome): Promise<{
  readonly journals: readonly BranchUpdateJournal[];
  readonly unsupported: readonly string[];
}> {
  const listing = await listJournalsDetailed(context, BRANCH_UPDATE_JOURNAL_KIND);

  return {
    journals: listing.journals,
    unsupported: listing.unsupported.map((entry) => entry.operationId),
  };
}

/** The journal of an operation, settled or not; `undefined` when there is none (or it was swept). */
export async function findBranchUpdateJournal(
  context: ResolvedProjectHome,
  operationId: string,
): Promise<BranchUpdateJournal | undefined> {
  if (!OPERATION_ID_PATTERN.test(operationId)) {
    return undefined;
  }

  return readJournal(context, BRANCH_UPDATE_JOURNAL_KIND, operationId);
}

/** The update of a checkout that has not settled (at most one: they exclude each other). */
export async function openBranchUpdateOf(
  context: ResolvedProjectHome,
  workspaceId: string,
): Promise<BranchUpdateJournal | undefined> {
  return (await listBranchUpdateJournals(context)).find(
    (journal) =>
      journal.plan.workspaceId === workspaceId && !BRANCH_UPDATE_STAGE_FACTS[journal.stage].settled,
  );
}

/** What a transition sets; what a stage does not keep is dropped. */
export interface BranchUpdatePatch {
  readonly executor?: ExecutorIdentity;
  readonly conflicts?: PayloadEvidence & { readonly count: number };
  readonly mergedIndexTree?: string;
  /** Set by every transition that writes the payload (`null`: none kept); otherwise carried. */
  readonly kept?: (PayloadEvidence & { readonly count: number }) | null;
  readonly commit?: BranchUpdateJournal['commit'];
  readonly resolvers?: readonly ResolverRecord[];
  readonly outcome?: BranchUpdateOutcome;
  readonly sha?: string;
  readonly reason?: string;
  readonly facts?: BranchUpdateRecoveryFacts;
}

/**
 * The journal after moving to `to`: a pure function of the record, the stage and the patch. An
 * illegal move throws `BRANCH_UPDATE_STATE_INVALID`. `executor` lives only in a mutating stage,
 * `commit` only in `commit-initiated`, `facts` only in `recovery-required`, `outcome` and `sha`
 * only in a settled stage; `reason` belongs to the stage that set it.
 */
export function nextBranchUpdate(
  journal: BranchUpdateJournal,
  to: BranchUpdateStage,
  patch: BranchUpdatePatch,
  now: string,
): BranchUpdateJournal {
  if (!canTransitionBranchUpdate(journal.stage, to)) {
    throw branchUpdateError(
      'BRANCH_UPDATE_STATE_INVALID',
      `A branch update cannot move from ${journal.stage} to ${to}.`,
    );
  }

  const facts = BRANCH_UPDATE_STAGE_FACTS[to];
  const conflicts = patch.conflicts ?? journal.conflicts;
  const mergedIndexTree = patch.mergedIndexTree ?? journal.mergedIndexTree;
  const kept = patch.kept === null ? undefined : (patch.kept ?? journal.kept);
  const commit = to === 'commit-initiated' ? (patch.commit ?? journal.commit) : undefined;
  const executor = facts.mutating ? (patch.executor ?? journal.executor) : undefined;

  return {
    version: journal.version,
    projectId: journal.projectId,
    operationId: journal.operationId,
    stage: to,
    plan: journal.plan,
    resolvers: patch.resolvers ?? journal.resolvers,
    createdAt: journal.createdAt,
    updatedAt: now,
    ...(executor !== undefined ? { executor } : {}),
    ...(conflicts !== undefined ? { conflicts } : {}),
    ...(mergedIndexTree !== undefined ? { mergedIndexTree } : {}),
    ...(kept !== undefined ? { kept } : {}),
    ...(commit !== undefined ? { commit } : {}),
    ...(facts.settled && patch.outcome !== undefined ? { outcome: patch.outcome } : {}),
    ...(facts.settled && patch.sha !== undefined ? { sha: patch.sha } : {}),
    ...(patch.reason !== undefined ? { reason: patch.reason } : {}),
    ...(to === 'recovery-required' && patch.facts !== undefined ? { facts: patch.facts } : {}),
    ...(facts.settled ? { settledAt: now } : {}),
  };
}

/** Another process moved the journal first: what the transition expected is no longer true. */
/**
 * A transition found the journal moved on. It is a `BRANCH_UPDATE_STATE_INVALID` refusal wherever a
 * caller does not translate it into a more specific one (Continue's `review-stale`).
 */
export class BranchUpdateMovedError extends BranchUpdateError {
  readonly current: BranchUpdateJournal;

  constructor(current: BranchUpdateJournal) {
    super(
      'BRANCH_UPDATE_STATE_INVALID',
      `The branch update changed meanwhile and is ${current.stage} now: check its status again.`,
      { stage: current.stage },
    );
    this.name = 'BranchUpdateMovedError';
    this.current = current;
  }
}

/** Payload files a transition writes before it publishes (the whole set: the store replaces it). */
export interface BranchUpdatePayload {
  readonly conflicts: readonly PinnedConflict[];
  readonly included?: readonly string[];
  /** The conflicts the owner accepted as Git left them (`commit-initiated`). */
  readonly accepted?: readonly string[];
  /** The accepted conflicts with the working file's hash then (see `BranchUpdateJournal.kept`). */
  readonly kept?: readonly KeptConflict[];
}

/** A conflict the owner accepted as Git left it, and its working file's hash then. */
export type KeptConflict = readonly [path: string, hash: string | null];

/** The evidence of the payload files, and their content. */
export function encodeBranchUpdatePayload(payload: BranchUpdatePayload): {
  readonly files: readonly { readonly sha256: string; readonly content: string }[];
  readonly conflicts: PayloadEvidence & { readonly count: number };
  readonly included?: PayloadEvidence & { readonly count: number };
  readonly accepted?: PayloadEvidence & { readonly count: number };
  readonly kept?: PayloadEvidence & { readonly count: number };
} {
  const encode = (value: unknown, count: number) => {
    const content = JSON.stringify(value);

    return {
      file: { sha256: sha256Hex(content), content },
      evidence: { sha256: sha256Hex(content), bytes: Buffer.byteLength(content, 'utf8'), count },
    };
  };

  const conflicts = encode(
    payload.conflicts.map((entry) =>
      entry.from !== undefined
        ? [entry.path, entry.kind, entry.pinned, entry.from]
        : [entry.path, entry.kind, entry.pinned],
    ),
    payload.conflicts.length,
  );
  const included =
    payload.included !== undefined && payload.included.length > 0
      ? encode(payload.included, payload.included.length)
      : undefined;

  const accepted =
    payload.accepted !== undefined && payload.accepted.length > 0
      ? encode(payload.accepted, payload.accepted.length)
      : undefined;

  const kept =
    payload.kept !== undefined && payload.kept.length > 0
      ? encode(payload.kept, payload.kept.length)
      : undefined;

  // Files with the same content are one file (the store writes each hash once).
  return {
    files: [
      conflicts.file,
      ...(included ? [included.file] : []),
      ...(accepted ? [accepted.file] : []),
      ...(kept ? [kept.file] : []),
    ],
    conflicts: conflicts.evidence,
    ...(included ? { included: included.evidence } : {}),
    ...(accepted ? { accepted: accepted.evidence } : {}),
    ...(kept ? { kept: kept.evidence } : {}),
  };
}

/**
 * Moves a stored journal to `to` as ONE read, compare and write under the Project Home control lock.
 * `from` lists the stages the caller expects; any other stage (or a false `guard`) is a
 * {@link BranchUpdateMovedError} carrying what is there now. `payload` is written before the record
 * is published, and its evidence is set on the record.
 */
export function transitionBranchUpdateJournal(
  context: ResolvedProjectHome,
  operationId: string,
  from: readonly BranchUpdateStage[],
  to: BranchUpdateStage,
  patch: BranchUpdatePatch | ((current: BranchUpdateJournal) => BranchUpdatePatch),
  now: string,
  options: {
    readonly guard?: (current: BranchUpdateJournal) => boolean;
    readonly payload?: BranchUpdatePayload;
    /** Runs inside the lock before the record is published (the claim check of a reservation). */
    readonly beforePublish?: () => Promise<void>;
  } = {},
): Promise<BranchUpdateJournal> {
  return withBranchUpdateLock(context, () =>
    transitionBranchUpdateJournalInLock(context, operationId, from, to, patch, now, options),
  );
}

/** {@link transitionBranchUpdateJournal} for a caller that holds the Project Home control lock. */
export async function transitionBranchUpdateJournalInLock(
  context: ResolvedProjectHome,
  operationId: string,
  from: readonly BranchUpdateStage[],
  to: BranchUpdateStage,
  patch: BranchUpdatePatch | ((current: BranchUpdateJournal) => BranchUpdatePatch),
  now: string,
  options: {
    readonly guard?: (current: BranchUpdateJournal) => boolean;
    readonly payload?: BranchUpdatePayload;
    readonly beforePublish?: () => Promise<void>;
  } = {},
): Promise<BranchUpdateJournal> {
  if (!holdsProjectControlLock(context)) {
    throw new Error('The Project Home control lock must be held.');
  }

  {
    const current = await readJournal(context, BRANCH_UPDATE_JOURNAL_KIND, operationId);
    if (current === undefined) {
      throw branchUpdateError('BRANCH_UPDATE_NOT_FOUND', 'The branch update does not exist.');
    }

    if (!from.includes(current.stage) || options.guard?.(current) === false) {
      throw new BranchUpdateMovedError(current);
    }

    let resolved = typeof patch === 'function' ? patch(current) : patch;
    if (options.payload !== undefined) {
      const encoded = encodeBranchUpdatePayload(options.payload);
      await writePayload(context, BRANCH_UPDATE_JOURNAL_KIND, operationId, encoded.files);
      resolved = {
        ...resolved,
        conflicts: encoded.conflicts,
        kept: encoded.kept ?? null,
        ...(to === 'commit-initiated'
          ? {
              commit: {
                tree: resolved.commit!.tree,
                ...(encoded.included ? { included: encoded.included } : {}),
                ...(encoded.accepted ? { accepted: encoded.accepted } : {}),
              },
            }
          : {}),
      };
    }

    const next = nextBranchUpdate(current, to, resolved, now);
    await options.beforePublish?.();
    await publishJournal(context, BRANCH_UPDATE_JOURNAL_KIND, next);
    if (BRANCH_UPDATE_STAGE_FACTS[next.stage].settled) {
      // A settled update needs its bridge no more; Recover releases one a crash left behind.
      if (next.plan.bridge !== undefined) {
        await releaseBridge(next.plan.root, operationId).catch(() => undefined);
      }

      await removeExpiredSettledJournals(context, BRANCH_UPDATE_JOURNAL_KIND, {
        retentionMs: BRANCH_UPDATE_SETTLED_RETENTION_MS,
        keepOperationId: operationId,
      }).catch(() => 0);
    }

    return next;
  }
}

/** Publishes the first record of an update (`reserved`) inside the caller's lock section. */
export async function publishReservedBranchUpdate(
  context: ResolvedProjectHome,
  journal: BranchUpdateJournal,
): Promise<void> {
  await publishJournal(context, BRANCH_UPDATE_JOURNAL_KIND, journal);
}

/** The verified conflict set C of a journal (empty before `conflicts`). */
export async function readConflictSet(
  context: ResolvedProjectHome,
  journal: BranchUpdateJournal,
): Promise<readonly PinnedConflict[]> {
  if (journal.conflicts === undefined) {
    return [];
  }

  const value: unknown = JSON.parse(
    await readPayload(context, BRANCH_UPDATE_JOURNAL_KIND, journal.operationId, journal.conflicts),
  );
  if (
    !Array.isArray(value) ||
    value.length !== journal.conflicts.count ||
    !value.every(
      (entry) =>
        Array.isArray(entry) &&
        (entry.length === 3 || (entry.length === 4 && typeof entry[3] === 'string')) &&
        typeof entry[0] === 'string' &&
        (CONFLICT_KINDS as readonly unknown[]).includes(entry[1]) &&
        (entry[2] === null || (typeof entry[2] === 'string' && /^[0-9a-f]{64}$/u.test(entry[2]))),
    )
  ) {
    throw invalidBranchUpdateJournal();
  }

  return (value as [string, ConflictEntry['kind'], string | null, string?][]).map(
    ([path, kind, pinned, from]) => ({
      path,
      kind,
      pinned,
      ...(from !== undefined ? { from } : {}),
    }),
  );
}

/** The verified paths the owner included at Continue (`commit-initiated` and after). */
export function readIncludedPaths(
  context: ResolvedProjectHome,
  journal: BranchUpdateJournal,
): Promise<readonly string[]> {
  return readPathList(context, journal, journal.commit?.included);
}

/** The verified conflicts the owner accepted as Git left them at Continue (`commit-initiated`). */
export function readAcceptedPaths(
  context: ResolvedProjectHome,
  journal: BranchUpdateJournal,
): Promise<readonly string[]> {
  return readPathList(context, journal, journal.commit?.accepted);
}

/** The conflicts the owner accepted at an earlier Continue, with the working file's hash then. */
export async function readKeptConflicts(
  context: ResolvedProjectHome,
  journal: BranchUpdateJournal,
): Promise<readonly KeptConflict[]> {
  if (journal.kept === undefined) {
    return [];
  }

  const value: unknown = JSON.parse(
    await readPayload(context, BRANCH_UPDATE_JOURNAL_KIND, journal.operationId, journal.kept),
  );
  if (
    !Array.isArray(value) ||
    value.length !== journal.kept.count ||
    !value.every(
      (entry) =>
        Array.isArray(entry) &&
        entry.length === 2 &&
        typeof entry[0] === 'string' &&
        (entry[1] === null || (typeof entry[1] === 'string' && /^[0-9a-f]{64}$/u.test(entry[1]))),
    )
  ) {
    throw invalidBranchUpdateJournal();
  }

  return value as KeptConflict[];
}

async function readPathList(
  context: ResolvedProjectHome,
  journal: BranchUpdateJournal,
  evidence: (PayloadEvidence & { readonly count: number }) | undefined,
): Promise<readonly string[]> {
  if (evidence === undefined) {
    return [];
  }

  const value: unknown = JSON.parse(
    await readPayload(context, BRANCH_UPDATE_JOURNAL_KIND, journal.operationId, evidence),
  );
  if (
    !Array.isArray(value) ||
    value.length !== evidence.count ||
    !value.every((path) => typeof path === 'string')
  ) {
    throw invalidBranchUpdateJournal();
  }

  return value;
}
