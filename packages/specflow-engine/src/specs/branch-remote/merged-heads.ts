import type { SpecFlowEngine } from '../../application';
import { openVersionControl } from '../../version-control';
import {
  containsCommit,
  hasHead,
  resolveBranchUpdateTarget,
  type MergedChange,
} from '../branch-update';
import { projectRemote } from './fetch';
import { readRemoteFetchRecord } from './store';

/** Update branch waits for it. */
const TIMEOUT_MS = 10_000;
const RETRY_AFTER_MS = 60_000;

/** When fetching a commit last failed, and the fetches that run, by repository and commit. */
const failedAt = new Map<string, number>();
const running = new Map<string, Promise<void>>();

/**
 * Brings the commits of the merged change requests that this repository does not have: the host can
 * merge a commit somebody added there and delete the branch, and no fetch of branches brings it then.
 * Without them nobody can tell merged work from new work. Only of merges the branch still has to
 * learn of, and only objects: no ref is written, so an unused one is gone after a while and is
 * fetched again. A failure is not an error, as what needs the commit says that it is not known; the
 * next try waits a minute or for a successful fetch.
 */
export async function fetchMergedHeads(
  engine: SpecFlowEngine,
  specId: string,
  merged: readonly MergedChange[],
  { retryAfterMs = RETRY_AFTER_MS }: { readonly retryAfterMs?: number } = {},
): Promise<void> {
  if (merged.length === 0) {
    return;
  }

  const { root, integration, policy } = await resolveBranchUpdateTarget(engine, specId);
  const into = 'missing' in integration ? undefined : integration.branch;
  const missing: MergedChange[] = [];
  for (const change of merged) {
    if (
      change.headRef !== undefined &&
      change.base === into &&
      !(await hasHead(root, change)) &&
      !(await containsCommit(root, 'HEAD', change.mergeCommit))
    ) {
      missing.push(change);
    }
  }

  const remote = missing.length === 0 ? undefined : await projectRemote(engine, policy);
  if (remote === undefined) {
    return;
  }

  const port = openVersionControl(engine).remote;
  const fetchedAt = Date.parse(
    (await readRemoteFetchRecord(engine.context, remote.name))?.fetchedAt ?? '',
  );
  for (const { headCommit, headRef } of missing) {
    const key = `${engine.context.project.gitCommonDir}\0${headCommit}`;
    const failed = failedAt.get(key);
    if (failed !== undefined && Date.now() - failed < retryAfterMs && !(fetchedAt > failed)) {
      continue;
    }

    const started =
      running.get(key) ??
      port
        .fetchObjects(root, remote, headRef!, TIMEOUT_MS)
        .then(({ ok }) => {
          if (ok) {
            failedAt.delete(key);
          } else {
            failedAt.set(key, Date.now());
          }
        })
        .finally(() => running.delete(key));
    running.set(key, started);
    await started;
  }
}
