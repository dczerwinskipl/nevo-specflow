import type { SpecFlowEngine } from '../../application';
import { forgetGitAnswers } from '../../git/ask-once';
import { runSharedWork } from '../../git/client-read';
import { openVersionControl } from '../../version-control';
import { isFullRef } from '../../version-control/git/refs';
import type { GitRemote, RemoteFetchResult } from '../../version-control/remote/port';
import {
  containsCommit,
  hasHead,
  resolveBranchUpdateTarget,
  type BranchRef,
  type MergedChange,
} from '../branch-update';
import { projectRemote } from './fetch';
import { readRemoteFetchRecord } from './store';

/** Update branch waits for it. */
const TIMEOUT_MS = 10_000;
const RETRY_AFTER_MS = 60_000;

/** When fetching a commit last failed, and the fetches that run, by repository and commit. */
const failedAt = new Map<string, number>();
const running = new Map<string, Promise<RemoteFetchResult>>();

/**
 * Brings the commits of the merged change requests that this repository does not have: the host can
 * merge a commit somebody added there and delete the branch, and no fetch of branches brings it then.
 * Without them nobody can tell merged work from new work. Only of merges the branch still has to
 * learn of, and only objects: no ref is written, so an unused one is gone after a while and is
 * fetched again. A failure is not an error, as what needs the commit says that it is not known; the
 * next try waits a minute or for a successful fetch. A remote that does not answer or refuses the
 * credentials is not asked for the others.
 */
export async function fetchMergedHeads(
  engine: SpecFlowEngine,
  ref: BranchRef,
  merged: readonly MergedChange[],
  { retryAfterMs = RETRY_AFTER_MS }: { readonly retryAfterMs?: number } = {},
): Promise<void> {
  if (merged.length === 0) {
    return;
  }

  const { root, integration, policy, named } = await resolveBranchUpdateTarget(engine, ref);
  const into = 'missing' in integration ? undefined : integration.branch;
  const missing: MergedChange[] = [];
  for (const change of merged) {
    if (
      change.base === into &&
      !(await hasHead(root, change)) &&
      !(await containsCommit(root, named?.head ?? 'HEAD', change.mergeCommit))
    ) {
      missing.push(change);
    }
  }

  const remote = missing.length === 0 ? undefined : await projectRemote(engine, policy);
  if (remote !== undefined) {
    await fetchHeads(engine, { root, remote, missing, retryAfterMs });
  }
}

/**
 * Brings the commits of `missing`, by the rules of {@link fetchMergedHeads}. A `headRef` that is not a
 * plain ref counts as absent.
 */
export async function fetchHeads(
  engine: SpecFlowEngine,
  {
    root,
    remote,
    missing,
    retryAfterMs = RETRY_AFTER_MS,
  }: {
    readonly root: string;
    readonly remote: GitRemote;
    readonly missing: readonly MergedChange[];
    readonly retryAfterMs?: number;
  },
): Promise<void> {
  const changes = missing.filter(({ headRef }) => headRef !== undefined && isFullRef(headRef));
  if (changes.length === 0) {
    return;
  }

  const port = openVersionControl(engine).remote;
  const fetchedAt = Date.parse(
    (await readRemoteFetchRecord(engine.context, remote.name))?.fetchedAt ?? '',
  );
  const keyOf = ({ headCommit }: MergedChange) =>
    `${engine.context.project.gitCommonDir}\0${headCommit}`;
  for (const [index, change] of changes.entries()) {
    const key = keyOf(change);
    const failed = failedAt.get(key);
    if (failed !== undefined && Date.now() - failed < retryAfterMs && !(fetchedAt > failed)) {
      continue;
    }

    const started =
      running.get(key) ??
      runSharedWork(() => port.fetchObjects(root, remote, change.headRef!, TIMEOUT_MS)).finally(
        () => running.delete(key),
      );
    running.set(key, started);
    const result = await started;
    // Here or for another read: what Git said of the missing commit is old.
    forgetGitAnswers();
    if (result.ok) {
      failedAt.delete(key);
      continue;
    }

    const isOfRemote = result.failure.kind !== 'other';
    for (const other of isOfRemote ? changes.slice(index) : [change]) {
      failedAt.set(keyOf(other), Date.now());
    }

    if (isOfRemote) {
      return;
    }
  }
}
