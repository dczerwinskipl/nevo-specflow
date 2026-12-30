import type {
  BranchUpdatePreview,
  BranchUpdateStatusView,
  ContinueReadiness,
} from '@nevo/specflow-contracts/specs';
import type { ConflictFile, RefusedView } from './statusView';

/** An update of the branch that is open. */
export type OpenOperation = Extract<BranchUpdateStatusView, { kind: 'operation' }>['operation'];

/**
 * The files as the Engine's readiness reads them (`resolution`, one rule for every client). Before
 * the readiness is read, nothing is shown resolved. What needs the owner comes first: files with
 * markers, then the ones Git left without them.
 */
export function conflictFiles(
  operation: OpenOperation,
  readiness: ContinueReadiness | undefined,
): ConflictFile[] {
  const read = new Map(readiness?.conflicts.map((entry) => [entry.path, entry]));

  const files = operation.conflicts.map((conflict): ConflictFile => {
    const state = read.get(conflict.path);

    return {
      path: conflict.path,
      kind: conflict.kind,
      from: conflict.from,
      state: state?.resolution ?? (conflict.kind === 'content' ? 'open' : 'choice-required'),
      present: state?.present ?? true,
    };
  });

  // Git left no conflict and says which files it solved from what it remembers: they are read alike.
  if (files.length === 0) {
    return (readiness?.rerereResolved ?? []).map((path) => ({
      path,
      kind: 'content',
      from: undefined,
      state: 'resolved',
      present: true,
    }));
  }

  return ORDER.flatMap((states) => files.filter(({ state }) => states.includes(state)));
}

/** Choosing a version does not move the file under the hand that chose it. */
const ORDER: readonly (readonly ConflictFile['state'][])[] = [
  ['open'],
  ['choice-required', 'accepted'],
  ['resolved'],
];

/** The edits Abort discards: conflicted files changed since the merge stopped. */
export const editedPaths = (readiness: ContinueReadiness | undefined): string[] =>
  (readiness?.conflicts ?? []).filter((file) => file.edited).map((file) => file.path);

/** There is no integration branch to compare with, or none that is set. */
export function refusedView(preview: BranchUpdatePreview): RefusedView | undefined {
  const missing = preview.blockers.find(({ kind }) => kind === 'integration-target-missing');
  if (missing) {
    return {
      kind: 'refused',
      reason: 'not-configured',
      candidates:
        missing.repository?.kind === 'integration-target-missing'
          ? missing.repository.candidates.map(({ branch }) => branch)
          : [],
    };
  }

  return preview.blockers.some(({ kind }) => kind === 'integration-branch-not-found')
    ? { kind: 'refused', reason: 'missing-ref' }
    : undefined;
}
