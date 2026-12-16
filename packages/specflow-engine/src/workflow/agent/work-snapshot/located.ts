import type { WorkflowSubject } from '../../state/model';
import { workSnapshotOf } from '../journal/model';
import type { AgentAttemptJournalStore } from '../journal/store';
import { listRefs } from './git';
import { workflowSubjectOf, type WorkSnapshotManifest } from './manifest';
import { parseWorkRef, WORK_REF_ROOT, type WorkRefState } from './refs';
import { readOwnSnapshot } from './runner';

/**
 * The located discarded work of a Specification (ADR 0037), read from its refs and the attempt
 * journals only: what the owner's operations and a Specification's Close both name. It depends on
 * the ref layout, the journal read and the manifest, never on the workflow or the Close.
 */

const LISTED_PATHS_MAX = 50;

/**
 * Discarded work as a Specification's Close names it: what it is and its ref, without whether
 * Restore could apply (Close deletes it either way). The owner confirms `ref` and `sha`.
 */
export interface DiscardedWorkSummary {
  readonly ref: string;
  readonly attemptId: string;
  readonly subject: WorkflowSubject;
  readonly step: string;
  readonly stepTitle: string;
  readonly attempt: number;
  /** How the attempt ended when its work was discarded. */
  readonly ended: 'suspended' | 'interrupted';
  /** When the owner discarded it. */
  readonly at: string;
  /** The snapshot commit and the commit it was taken on. */
  readonly sha: string;
  readonly base: string;
  /** The first files of it (sorted) and how many there are. */
  readonly paths: readonly string[];
  readonly count: number;
}

export interface Located {
  readonly root: string;
  readonly ref: string;
  readonly state: WorkRefState;
  readonly sha: string;
  readonly manifest: WorkSnapshotManifest;
  readonly base: string;
  /** The snapshot's index commit (its staged state). */
  readonly index: string;
}

/**
 * The refs of a Specification's discarded work whose discard finished: the discarding attempt's
 * `work-snapshot` post action is `done` and names this snapshot. A ref published by a discard that
 * has not cleaned its files yet (or whose clean failed and waits for a retry) is not discarded work
 * yet: its files are still in the checkout and held, so it is neither listed nor restored nor
 * dropped.
 */
export async function listLocated(
  dependencies: { readonly journal: Pick<AgentAttemptJournalStore, 'read'> },
  root: string,
  specId: string,
): Promise<readonly Located[]> {
  const located: Located[] = [];
  for (const state of ['discarded', 'restore-requested'] as const) {
    for (const row of await listRefs(root, `${WORK_REF_ROOT}/${state}/${specId}/`)) {
      const parsed = parseWorkRef(row.ref);
      if (parsed === undefined) {
        continue;
      }

      const journal = await dependencies.journal.read(parsed.attemptId).catch(() => undefined);
      if (journal === undefined || workSnapshotOf(journal)?.sha !== row.sha) {
        continue;
      }

      const own = await readOwnSnapshot(root, row.sha, parsed.attemptId).catch(() => undefined);
      if (own?.manifest.specId === specId) {
        located.push({
          root,
          ref: row.ref,
          state,
          sha: row.sha,
          manifest: own.manifest,
          base: own.base,
          index: own.index,
        });
      }
    }
  }

  return located;
}

/** What a located ref holds, as a listing names it. */
export function summaryOf(entry: Located): DiscardedWorkSummary {
  const paths = entry.manifest.paths.map((path) => path.path).sort();

  return {
    ref: entry.ref,
    attemptId: entry.manifest.attemptId,
    subject: workflowSubjectOf(entry.manifest),
    step: entry.manifest.step,
    stepTitle: entry.manifest.stepTitle,
    attempt: entry.manifest.attempt,
    ended: entry.manifest.ended,
    at: entry.manifest.at,
    sha: entry.sha,
    base: entry.base,
    paths: paths.slice(0, LISTED_PATHS_MAX),
    count: paths.length,
  };
}

/** Newest first. */
export function newestFirst<T extends { readonly at: string }>(items: T[]): T[] {
  return items.sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));
}

/**
 * The discarded work a Close of the Specification deletes, named before it (ADR 0037): exactly the
 * refs {@link listLocated} finds in `root`, the same set the Close deletes, without judging Restore.
 * Throws when the refs cannot be read: a Close never deletes what was not named.
 */
export async function listClosingWork(
  dependencies: { readonly journal: Pick<AgentAttemptJournalStore, 'read'> },
  root: string,
  specId: string,
): Promise<readonly DiscardedWorkSummary[]> {
  return newestFirst((await listLocated(dependencies, root, specId)).map(summaryOf));
}
