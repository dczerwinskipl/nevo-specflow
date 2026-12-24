import { ledgerAuthorsOf, type LedgerEntry } from '../durable/ledger/model';
import { isFindingDecisionPath, runRecordOfEntry } from '../execution-paths';

/**
 * A run is stored in its state file and its history entries (`workflow/state/run-history.ts`), and a
 * commit takes all of them or none: a state without its entries is corrupt in HEAD. So an owner's
 * commit is planned on runs, not on their files: {@link foldRunRecords} replaces the ledger entries of
 * a run's files by one entry at the state file's path, and `expand` turns planned paths back into the
 * paths the ledger holds.
 *
 * An owner's decision about a finding (ADR 0040) is an entry of its own once HEAD holds the history it
 * refers to: it leaves the state file as it is, so it is committed while an agent's attempt is open. It
 * joins its run only while another history entry of that run is uncommitted, since the entry may be
 * the one that raised the finding.
 */
export interface FoldedRunRecords {
  /** One entry per path outside the run records and one per run, at its state file's path. */
  readonly entries: readonly LedgerEntry[];
  /** The ledger paths of planned paths, sorted. */
  readonly expand: (paths: readonly string[]) => string[];
}

export function foldRunRecords(
  entries: readonly LedgerEntry[],
  directory: string,
): FoldedRunRecords {
  const recordOf = (path: string) => runRecordOfEntry(directory, path);
  const withEntries = new Set(
    entries.flatMap(({ path }) => (isFindingDecisionPath(path) ? [] : (recordOf(path) ?? []))),
  );
  const files = new Map<string, LedgerEntry[]>();
  for (const entry of entries) {
    const run = recordOf(entry.path);
    const alone = run !== undefined && isFindingDecisionPath(entry.path) && !withEntries.has(run);
    const record = run === undefined || alone ? entry.path : run;
    const group = files.get(record) ?? [];
    // The state file first: it holds every operation of the run in their order.
    files.set(record, entry.path === record ? [entry, ...group] : [...group, entry]);
  }

  return {
    entries: [...files].flatMap(([path, group]) => foldedEntry(path, group)),
    expand: (paths) =>
      [
        ...new Set(paths.flatMap((path) => files.get(path)?.map((entry) => entry.path) ?? [path])),
      ].sort(),
  };
}

function foldedEntry(path: string, group: readonly LedgerEntry[]): LedgerEntry[] {
  const [first] = group;
  if (first === undefined || (group.length === 1 && first.path === path)) {
    return [...group];
  }

  const operationIds = [...new Set(group.flatMap((entry) => entry.operationIds))];
  const forgotten = group.some((entry) => entry.operationCount > entry.operationIds.length);
  const executions = new Map(
    group.flatMap((entry) => entry.executions ?? []).map((made) => [made.operationId, made]),
  );
  const authors = group.map(ledgerAuthorsOf);

  return [
    {
      ...first,
      path,
      operationIds,
      operationCount: operationIds.length + (forgotten ? 1 : 0),
      ...(executions.size > 0 ? { executions: [...executions.values()] } : {}),
      authors: {
        executions: [...new Set(authors.flatMap((author) => author.executions))].sort(),
        ...(authors.some((author) => author.unattributed === true)
          ? { unattributed: true as const }
          : {}),
      },
    },
  ];
}
