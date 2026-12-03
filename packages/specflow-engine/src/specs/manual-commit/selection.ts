/**
 * What a manual commit may hold, decided from the ledger alone (ADR 0018 decision 8): the entries of
 * the scope, the optional subset closed under shared operation ids, and the paths whose content was
 * edited since the Engine left it. Pure: no I/O, no Git.
 */
import { sha256Hex } from '../../hash';
import { ledgerOwnerKey, type LedgerRecord } from '../durable/ledger/model';
import { ledgerRevisionOf } from '../durable/ledger/revision';

/** One ledger entry as the manual commit sees it: the entry plus the owner whose record holds it. */
export interface ScopeEntry {
  /** Owner key (`definitions`, `specification-<id>`). */
  readonly owner: string;
  readonly path: string;
  /** sha256 of the content the Engine left on disk; `null` for a removed file. */
  readonly postSha256: string | null;
  readonly operationIds: readonly string[];
  readonly operationCount: number;
  readonly recordedAt: string;
  readonly reason: string;
}

const byPath = (left: { path: string }, right: { path: string }): number =>
  left.path < right.path ? -1 : left.path > right.path ? 1 : 0;

/** Every entry of the records, with its owner, sorted by path. */
export function scopeEntriesOf(records: readonly LedgerRecord[]): ScopeEntry[] {
  return records
    .flatMap((record) =>
      record.entries.map((entry) => ({
        owner: ledgerOwnerKey(record.owner),
        path: entry.path,
        postSha256: entry.postSha256,
        operationIds: entry.operationIds,
        operationCount: entry.operationCount,
        recordedAt: entry.recordedAt,
        reason: entry.reason,
      })),
    )
    .sort(byPath);
}

/** The `ledgerRevision` of the entries of a scope (the same value `GET .../uncommitted` quotes). */
export function revisionOfScope(
  entries: readonly Pick<ScopeEntry, 'path' | 'postSha256'>[],
): string {
  return ledgerRevisionOf(entries);
}

/**
 * The revision of a scope's operations: sha256 of the sorted entries with their post-images, operation
 * counts and kept operation ids. Unlike `ledgerRevision` (content only), it changes with any operation
 * recorded since, even one that left the same content: what a plan that judged who wrote each path
 * (`commitExecutionState`) passes as `operationsRevision`, so the commit is admitted only on the
 * operations it was planned on.
 */
export function operationsRevisionOf(
  entries: readonly Pick<ScopeEntry, 'path' | 'postSha256' | 'operationIds' | 'operationCount'>[],
): string {
  const lines = entries.map(
    (entry) =>
      `${entry.path}:${entry.postSha256 ?? 'absent'}:${String(entry.operationCount)}:${entry.operationIds.join(',')}`,
  );
  lines.sort((left, right) => (left < right ? -1 : left > right ? 1 : 0));

  return sha256Hex(lines.join('\n'));
}

/**
 * The paths that must travel together with `seed`: an operation's file and its registry change are
 * never split, so every path that shares an operation id with a selected path is selected too, and
 * so on transitively. Sorted. Entries keep at most their newest `LEDGER_MAX_OPERATION_IDS`
 * operation ids, so an entry whose `operationCount` exceeds its ids has forgotten operations that may
 * have touched other paths. When any entry of the scope is truncated that way, closure cannot be
 * proven: the answer is `unprovable` with the truncated paths, and the caller refuses (only a
 * selection of every entry of the scope can never split an operation, see {@link selectEntries}).
 *
 * `unlinked` paths join no operations: one is selected only when asked for (in `seed`) and pulls
 * nothing in, and no other path pulls it in. It is for a shared registry that every operation of a
 * kind rewrites whole (the Task index), which would otherwise tie all such operations into one; its
 * caller decides on its own when it may go (`commitExecutionState`). Its truncation does not count.
 *
 * `authorsJudged`: the caller selected by each entry's durable authors, so that every entry an
 * author of the selection touched is selected or refused before (the attempt commit, D15); a
 * truncated entry then splits nothing and is judged by its known ids like any other.
 */
export function closureOf(
  entries: readonly ClosureEntry[],
  seed: Iterable<string>,
  unlinked: ReadonlySet<string> = new Set(),
  authorsJudged = false,
): Closure {
  const selected = new Set(seed);
  const linked = entries.filter((entry) => !unlinked.has(entry.path));
  const truncated = linked
    .filter((entry) => entry.operationCount > entry.operationIds.length)
    .map((entry) => entry.path)
    .sort();
  if (!authorsJudged && selected.size > 0 && truncated.length > 0) {
    return { ok: false, kind: 'unprovable', truncated };
  }

  const byOperation = new Map<string, string[]>();
  for (const entry of linked) {
    for (const id of entry.operationIds) {
      byOperation.set(id, [...(byOperation.get(id) ?? []), entry.path]);
    }
  }

  const byPathEntries = new Map(linked.map((entry) => [entry.path, entry]));
  const queue = [...selected];
  while (queue.length > 0) {
    const path = queue.pop()!;
    for (const id of byPathEntries.get(path)?.operationIds ?? []) {
      for (const other of byOperation.get(id) ?? []) {
        if (!selected.has(other)) {
          selected.add(other);
          queue.push(other);
        }
      }
    }
  }

  return { ok: true, paths: [...selected].sort() };
}

/** What {@link closureOf} reads of an entry (a {@link ScopeEntry}, or a ledger entry itself). */
export type ClosureEntry = Pick<ScopeEntry, 'path' | 'operationIds' | 'operationCount'>;

/**
 * What {@link closureOf} proves: the paths that travel with the seed, or `unprovable` when an entry
 * forgot some of its operations (`truncated`: those entries' paths, sorted).
 */
export type Closure =
  | { readonly ok: true; readonly paths: string[] }
  | { readonly ok: false; readonly kind: 'unprovable'; readonly truncated: string[] };

export type SubsetCheck =
  | { readonly ok: true; readonly selected: readonly ScopeEntry[] }
  /** Paths that are not ledger paths of the scope. */
  | { readonly ok: false; readonly kind: 'unknown-path'; readonly paths: readonly string[] }
  /** The subset splits an operation: `paths` is the closure it needs. */
  | { readonly ok: false; readonly kind: 'not-closed'; readonly paths: readonly string[] }
  /** Closure cannot be proven (see {@link closureOf}): `paths` are the truncated entries. */
  | { readonly ok: false; readonly kind: 'closure-unprovable'; readonly paths: readonly string[] };

/**
 * Checks the optional subset against the entries of the scope; without one, every entry is selected.
 * `unlinked` as in {@link closureOf}. A subset that names every entry of the scope splits nothing, so
 * it is selected even when closure cannot be proven; any other subset is then `closure-unprovable`.
 */
export function selectEntries(
  entries: readonly ScopeEntry[],
  requested: readonly string[] | undefined,
  unlinked: ReadonlySet<string> = new Set(),
  authorsJudged = false,
): SubsetCheck {
  if (requested === undefined) {
    return { ok: true, selected: entries };
  }

  const known = new Set(entries.map((entry) => entry.path));
  const wanted = [...new Set(requested)];
  const unknown = wanted.filter((path) => !known.has(path)).sort();
  if (unknown.length > 0) {
    return { ok: false, kind: 'unknown-path', paths: unknown };
  }

  const closure = closureOf(entries, wanted, unlinked, authorsJudged);
  if (!closure.ok) {
    if (wanted.length !== known.size) {
      return { ok: false, kind: 'closure-unprovable', paths: closure.truncated };
    }
  } else if (closure.paths.length !== wanted.length) {
    return { ok: false, kind: 'not-closed', paths: closure.paths };
  }

  const chosen = new Set(wanted);

  return { ok: true, selected: entries.filter((entry) => chosen.has(entry.path)) };
}

/**
 * What the working tree holds for a path: the sha256 of its content, `null` when the path is absent and
 * `undefined` when it holds something that cannot be read as a file (a directory, a denied file).
 */
export type WorkingContent = string | null | undefined;

/**
 * The selected paths whose content is not the post-image the ledger recorded (someone edited the file
 * since, or removed it, or put something else there). Any of them refuses the whole request.
 */
export function editedSince(
  entries: readonly ScopeEntry[],
  working: ReadonlyMap<string, WorkingContent>,
): string[] {
  return entries
    .filter((entry) => {
      const content = working.get(entry.path);

      return content === undefined || content !== entry.postSha256;
    })
    .map((entry) => entry.path)
    .sort();
}

/**
 * A path outside the ledger a commit takes too, only while its working content is `sha256` (`null`:
 * the path is removed); `oversize` was never hashed and is never committed. The changed files an
 * agent attempt declared (D15).
 */
export interface DeclaredCommitPath {
  readonly path: string;
  readonly sha256: string | null;
  readonly oversize?: true;
}

/** The declared paths whose working content is not the recorded one (or was never hashed). */
export function declaredEdited(
  declared: readonly DeclaredCommitPath[],
  working: ReadonlyMap<string, WorkingContent>,
): string[] {
  return declared
    .filter((entry) => {
      const content = working.get(entry.path);

      return entry.oversize === true || content === undefined || content !== entry.sha256;
    })
    .map((entry) => entry.path)
    .sort();
}

/** The canonical hash of a request (the operation id is not part of it): the idempotency key of the body. */
export function fingerprintOfRequest(input: {
  readonly scope: string;
  readonly specId: string | undefined;
  readonly message: string;
  readonly paths: readonly string[] | undefined;
  readonly ledgerRevision: string | undefined;
  readonly unlinkedPaths?: readonly string[] | undefined;
  readonly declared?: readonly DeclaredCommitPath[] | undefined;
  readonly authorsJudged?: boolean | undefined;
  readonly adoptEdited?: boolean | undefined;
  readonly operationsRevision?: string | undefined;
}): string {
  return sha256Hex(
    JSON.stringify({
      scope: input.scope,
      specId: input.specId ?? null,
      message: input.message,
      paths: input.paths === undefined ? null : [...new Set(input.paths)].sort(),
      ledgerRevision: input.ledgerRevision ?? null,
      // Absent and empty are one request: the key of every other request stays what it was.
      ...(input.unlinkedPaths !== undefined && input.unlinkedPaths.length > 0
        ? { unlinkedPaths: [...new Set(input.unlinkedPaths)].sort() }
        : {}),
      ...(input.declared !== undefined && input.declared.length > 0
        ? {
            declared: [...input.declared]
              .sort((left, right) => (left.path < right.path ? -1 : 1))
              .map((entry) => [entry.path, entry.sha256, entry.oversize === true]),
          }
        : {}),
      ...(input.authorsJudged === true ? { authorsJudged: true } : {}),
      ...(input.adoptEdited === true ? { adoptEdited: true } : {}),
      ...(input.operationsRevision !== undefined
        ? { operationsRevision: input.operationsRevision }
        : {}),
    }),
  );
}
