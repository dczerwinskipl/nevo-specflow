import { GitCapabilityError } from '../../../git/errors';
import type { CommitAdmissionRequest } from '../../../version-control/commits/port';
import type { DocumentBatchRecord } from '../changes/journal';
import type { QueueRuntime } from './runtime';

/** The commit an attempt of the batch prepared, when the branch of the batch holds it. */
export async function landedBatchCommit(
  rt: QueueRuntime,
  batch: DocumentBatchRecord,
): Promise<{ readonly sha: string; readonly paths: readonly string[] } | undefined> {
  const sha = batch.preparedCommit;
  const paths =
    sha === undefined
      ? undefined
      : await rt.commits.landedCommit(rt.checkout.root, batch.branch, sha);

  return sha !== undefined && paths !== undefined ? { sha, paths } : undefined;
}

/** A request the port's read-only `preflight` accepts for the batch (or a subset of its paths). */
export function preflightRequest(
  rt: QueueRuntime,
  batch: DocumentBatchRecord,
  paths: readonly string[],
): CommitAdmissionRequest {
  return {
    root: rt.checkout.root,
    expectedBranch: batch.branch,
    paths,
    operationId: batch.operationId,
    kind: 'document-change',
    subject: 'preflight',
  };
}

/** The most read-only checks a search for the refused paths of one batch makes. */
export const REFUSED_PATH_SEARCH_MAX_CHECKS = 64;
/** The longest such a search may take. */
export const REFUSED_PATH_SEARCH_MAX_MS = 30_000;

/**
 * The paths of `paths` that the port refuses with `reason` (for example `path-ignored`), found by
 * halving: a read-only preflight per subset. The search has a budget of
 * {@link REFUSED_PATH_SEARCH_MAX_CHECKS} checks and {@link REFUSED_PATH_SEARCH_MAX_MS}; when it runs
 * out the answer is `undefined` and the caller fails the whole batch.
 */
export async function pathsRefusedWith(
  rt: QueueRuntime,
  batch: DocumentBatchRecord,
  paths: readonly string[],
  reason: string,
): Promise<string[] | undefined> {
  const startedAt = rt.clock.monotonicMs();
  let checks = 0;
  const exhausted = (): boolean =>
    checks >= REFUSED_PATH_SEARCH_MAX_CHECKS ||
    rt.clock.monotonicMs() - startedAt >= REFUSED_PATH_SEARCH_MAX_MS;
  const refuses = async (subset: readonly string[]): Promise<boolean> => {
    checks += 1;
    try {
      await rt.commits.preflight(preflightRequest(rt, batch, subset));

      return false;
    } catch (error) {
      return error instanceof GitCapabilityError && error.reason === reason;
    }
  };

  const search = async (subset: readonly string[]): Promise<string[] | undefined> => {
    if (subset.length === 0) {
      return [];
    }

    if (exhausted()) {
      return undefined;
    }

    if (!(await refuses(subset))) {
      return [];
    }

    if (subset.length === 1) {
      return [...subset];
    }

    const middle = Math.ceil(subset.length / 2);
    const left = await search(subset.slice(0, middle));
    const right = left === undefined ? undefined : await search(subset.slice(middle));

    return left === undefined || right === undefined ? undefined : [...left, ...right];
  };

  return search(paths);
}
