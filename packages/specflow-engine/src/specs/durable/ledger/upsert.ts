import {
  ledgerAuthorsOf,
  withLedgerAuthor,
  LEDGER_MAX_OPERATION_IDS,
  LEDGER_VERSION,
  LedgerLimitError,
  exceedsLedgerLimit,
  type LedgerEntry,
  type LedgerOwner,
  type LedgerReason,
  type LedgerRecord,
} from './model';

/** The post-image of one path an operation leaves uncommitted. */
export interface LedgerPathChange {
  readonly path: string;
  /** sha256 of the content on disk after the operation; `null` for a removed file. */
  readonly postSha256: string | null;
}

/** What an operation records: its id, why, when, and the paths it changed. */
export interface LedgerUpsert {
  readonly operationId: string;
  readonly reason: LedgerReason;
  readonly recordedAt: string;
  readonly paths: readonly LedgerPathChange[];
  /** The execution claim of the agent Turn that made the operation, when one did (D11). */
  readonly executionId?: string;
  /** Pinned by the first entry of an empty record; ignored when the record already has entries. */
  readonly branch: string | null;
  readonly head: string | null;
}

/** Where a record lives; the identity a new record is created with. */
export interface LedgerSubject {
  readonly projectId: string;
  readonly workspaceId: string;
  readonly workspaceRoot: string;
  readonly owner: LedgerOwner;
}

function sortedByPath(entries: readonly LedgerEntry[]): LedgerEntry[] {
  return [...entries].sort((left, right) =>
    left.path < right.path ? -1 : left.path > right.path ? 1 : 0,
  );
}

const writtenElsewhere = (
  entries: ReadonlyMap<string, LedgerEntry>,
  operationId: string,
  path: string,
): boolean =>
  [...entries.values()].some(
    (entry) => entry.path !== path && entry.operationIds.includes(operationId),
  );

/**
 * The operation ids an entry keeps, at most {@link LEDGER_MAX_OPERATION_IDS}. An operation that left
 * only this path (`alone`) ties no files together, so a later such operation of the same author stands
 * for it: it goes first and is not counted (`represented`). A path saved any number of times on its own
 * therefore never makes the closure of a commit unprovable. Only when there is none is the oldest id
 * forgotten; it stays in `operationCount`.
 */
function boundedOperations(
  ids: readonly string[],
  factsOf: (id: string) => { readonly alone: boolean; readonly author: string | undefined },
): { readonly operationIds: readonly string[]; readonly represented: number } {
  const operationIds = [...ids];
  let represented = 0;
  while (operationIds.length > LEDGER_MAX_OPERATION_IDS) {
    const facts = operationIds.map(factsOf);
    const spare = facts.findIndex(
      ({ alone, author }, index) =>
        alone && facts.slice(index + 1).some((later) => later.alone && later.author === author),
    );
    represented += spare === -1 ? 0 : 1;
    operationIds.splice(Math.max(0, spare), 1);
  }

  return { operationIds, represented };
}

/**
 * The record after an operation recorded its paths. Pure and idempotent by operation id: a path whose
 * entry already lists the operation is left as it is, so a re-run after a stop adds nothing twice.
 * Updating a path replaces its post-image and appends the id (at most 50 are kept,
 * {@link boundedOperations}); an entry exists exactly once per path. A write that would add a distinct path
 * beyond the limit ({@link exceedsLedgerLimit}) throws {@link LedgerLimitError} and changes nothing.
 * Returns the same object when nothing changed.
 */
export function applyLedgerUpsert(
  record: LedgerRecord | undefined,
  subject: LedgerSubject,
  upsert: LedgerUpsert,
): LedgerRecord {
  const entries = new Map((record?.entries ?? []).map((entry) => [entry.path, entry]));
  if (
    exceedsLedgerLimit(new Set([...entries.keys(), ...upsert.paths.map((change) => change.path)]))
  ) {
    throw new LedgerLimitError();
  }

  let changed = false;
  for (const change of upsert.paths) {
    const known = entries.get(change.path);
    if (known?.operationIds.includes(upsert.operationId) === true) {
      continue;
    }

    changed = true;
    const { operationIds, represented } = boundedOperations(
      [...(known?.operationIds ?? []), upsert.operationId],
      (id) => {
        const made = known?.executions?.find((execution) => execution.operationId === id);

        return id === upsert.operationId
          ? { alone: upsert.paths.length === 1, author: upsert.executionId }
          : { alone: !writtenElsewhere(entries, id, change.path), author: made?.executionId };
      },
    );
    // Kept only for the operations the entry still lists.
    const executions = [
      ...(known?.executions ?? []),
      ...(upsert.executionId !== undefined
        ? [{ operationId: upsert.operationId, executionId: upsert.executionId }]
        : []),
    ].filter((execution) => operationIds.includes(execution.operationId));
    entries.set(change.path, {
      path: change.path,
      postSha256: change.postSha256,
      operationIds,
      operationCount: (known?.operationCount ?? 0) + 1 - represented,
      recordedAt: upsert.recordedAt,
      reason: upsert.reason,
      ...(executions.length > 0 ? { executions } : {}),
      authors: withLedgerAuthor(
        known !== undefined ? ledgerAuthorsOf(known) : undefined,
        upsert.executionId,
      ),
    });
  }

  if (!changed && record !== undefined) {
    return record;
  }

  const empty = record === undefined || record.entries.length === 0;

  return {
    version: LEDGER_VERSION,
    projectId: subject.projectId,
    workspaceId: subject.workspaceId,
    workspaceRoot: subject.workspaceRoot,
    owner: subject.owner,
    branch: empty ? upsert.branch : record.branch,
    head: empty ? upsert.head : record.head,
    createdAt: record?.createdAt ?? upsert.recordedAt,
    updatedAt: upsert.recordedAt,
    entries: sortedByPath([...entries.values()]),
  };
}

/** The record without the entries of `paths` (the ones a commit now holds); the same object when none matched. */
export function removeLedgerPaths(
  record: LedgerRecord,
  paths: ReadonlySet<string>,
  updatedAt: string,
): LedgerRecord {
  const kept = record.entries.filter((entry) => !paths.has(entry.path));
  if (kept.length === record.entries.length) {
    return record;
  }

  return { ...record, updatedAt, entries: kept };
}
