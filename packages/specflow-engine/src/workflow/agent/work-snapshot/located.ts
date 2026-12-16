import type { WorkflowSubject } from '../../state/model';
import { workSnapshotOf } from '../journal/model';
import type { AgentAttemptJournalStore } from '../journal/store';
import { listRefs } from './git';
import {
  workflowSubjectOf,
  type WorkSnapshotDisposition,
  type WorkSnapshotManifest,
} from './manifest';
import { parseWorkRef, WORK_REF_ROOT, WORK_REF_STATES, type WorkRefState } from './refs';
import { readOwnSnapshot } from './runner';

/**
 * The located secured work of a Specification (ADR 0037), read from its refs and the attempt
 * journals only: what the owner's operations and a Specification's Close both name. It depends on
 * the ref layout, the journal read and the manifest, never on the workflow or the Close.
 */

const LISTED_PATHS_MAX = 50;

/**
 * Secured work as a Specification's Close names it: what it is and its ref, without whether
 * Restore could apply (Close deletes it either way). The owner confirms `ref` and `sha`.
 */
export interface SecuredWorkSummary {
  readonly ref: string;
  /** How the owner secured it: set aside or discarded (a restore requested keeps it). */
  readonly disposition: WorkSnapshotDisposition;
  readonly attemptId: string;
  readonly subject: WorkflowSubject;
  readonly step: string;
  readonly stepTitle: string;
  readonly attempt: number;
  /** How the attempt ended when its work was secured. */
  readonly ended: 'suspended' | 'interrupted';
  /** When the owner secured it. */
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
 * The refs of a Specification's secured work whose set-aside or discard finished: the securing attempt's
 * `work-snapshot` post action is `done` and names this snapshot. A ref published by a set-aside or discard that
 * has not cleaned its files yet (or whose clean failed and waits for a retry) is not secured work
 * yet: its files are still in the checkout and held, so it is neither listed nor restored nor
 * dropped.
 */
export async function listLocated(
  dependencies: { readonly journal: Pick<AgentAttemptJournalStore, 'read'> },
  root: string,
  specId: string,
): Promise<readonly Located[]> {
  const located: Located[] = [];
  for (const state of WORK_REF_STATES) {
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
export function summaryOf(entry: Located): SecuredWorkSummary {
  const paths = entry.manifest.paths.map((path) => path.path).sort();

  return {
    ref: entry.ref,
    disposition: entry.manifest.disposition,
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
 * Set-aside work that keeps a Specification from closing (ADR 0037): Close never deletes set-aside
 * work, so the owner restores or drops it first. `unreadable`: a `set-aside` ref of the
 * Specification that cannot be read as finished set-aside work (its journal is gone or unreadable,
 * or its set-aside has not finished); only its ref can be named.
 */
export type SetAsideBlocker =
  | { readonly kind: 'set-aside'; readonly work: SecuredWorkSummary }
  | { readonly kind: 'unreadable'; readonly ref: string };

/** What a Close of the Specification meets: the discarded work it deletes and the set-aside work that blocks it. */
export interface ClosingWork {
  /** Discarded work (a restore requested included), newest first: exactly what the Close deletes. */
  readonly deleted: readonly SecuredWorkSummary[];
  /** Set-aside work (a restore requested included) and unreadable `set-aside` refs: Close refuses while any exist. */
  readonly setAside: readonly SetAsideBlocker[];
}

/**
 * The secured work a Close of the Specification meets, named before it (ADR 0037): the refs
 * {@link listLocated} finds in `root`, split by disposition, without judging Restore. Discarded work
 * is what the Close deletes; set-aside work, and any `set-aside` ref that cannot be read, blocks it.
 * Throws when the refs cannot be read: a Close never deletes what was not named.
 */
export async function listClosingWork(
  dependencies: { readonly journal: Pick<AgentAttemptJournalStore, 'read'> },
  root: string,
  specId: string,
): Promise<ClosingWork> {
  const located = await listLocated(dependencies, root, specId);
  const known = new Set(located.map((entry) => entry.ref));
  const summaries = newestFirst(located.map(summaryOf));
  const unreadable = (await listRefs(root, `${WORK_REF_ROOT}/set-aside/${specId}/`))
    .filter((row) => !known.has(row.ref))
    .map((row) => ({ kind: 'unreadable' as const, ref: row.ref }));

  return {
    deleted: summaries.filter((item) => item.disposition === 'discard'),
    setAside: [
      ...summaries
        .filter((item) => item.disposition === 'set-aside')
        .map((work) => ({ kind: 'set-aside' as const, work })),
      ...unreadable,
    ],
  };
}
