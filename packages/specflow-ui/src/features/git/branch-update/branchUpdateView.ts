import type {
  BranchUpdatePreview,
  BranchUpdateStatusView,
  ContinueReadiness,
} from '@nevo/specflow-contracts/specs';
import type { ConflictFile, MergeView, RefusedView } from './statusView';

/** An update of the branch that is open. */
export type OpenOperation = Extract<BranchUpdateStatusView, { kind: 'operation' }>['operation'];

/**
 * The files as the Engine's readiness reads them (`resolution`, one rule for every client). Before
 * the readiness is read, nothing is shown resolved.
 */
export function conflictFiles(
  operation: OpenOperation,
  readiness: ContinueReadiness | undefined,
): ConflictFile[] {
  const read = new Map(readiness?.conflicts.map((entry) => [entry.path, entry]));

  return operation.conflicts.map((conflict) => {
    const state = read.get(conflict.path);

    return {
      path: conflict.path,
      kind: conflict.kind,
      from: conflict.from,
      state: state?.resolution ?? (conflict.kind === 'content' ? 'open' : 'choice-required'),
      present: state?.present ?? true,
    };
  });
}

/** The edits Abort discards: conflicted files changed since the merge stopped. */
export const editedPaths = (readiness: ContinueReadiness | undefined): string[] =>
  (readiness?.conflicts ?? []).filter((file) => file.edited).map((file) => file.path);

/** Who acts on a stopped merge now. */
export function mergeMode(
  operation: OpenOperation,
  files: readonly ConflictFile[],
  readiness: ContinueReadiness | undefined,
  { isLocal, isStopping }: { readonly isLocal: boolean; readonly isStopping: boolean },
): MergeView['mode'] {
  // Resolved files are read from the checkout: a reload, which forgets the choice of Resolve locally,
  // does not hide Continue. A file without markers that nobody changed is not one resolved here: with
  // nothing resolved yet the owner chooses how first.
  const isAnyResolved =
    readiness?.conflicts.some(
      ({ edited, resolution }) =>
        edited && (resolution === 'resolved' || resolution === 'accepted'),
    ) === true ||
    (isLocal && files.every((file) => file.state !== 'open'));

  return readiness?.turnRunning === true || isStopping
    ? 'resolving'
    : operation.resolvers.length > 0 ||
        readiness?.rerereResolved !== undefined ||
        files.length === 0 ||
        isAnyResolved
      ? 'review'
      : 'conflicts';
}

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
