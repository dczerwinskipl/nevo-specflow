import type { SpecFlowEngine } from '../../../application';
import { remoteBranchOf } from '../../../version-control/git/refs';
import { readProjectGitPolicy } from '../../../version-control/worktrees/config';
import { fetchProjectRemote } from '../../branch-remote';
import type { CreateClientIntent } from '../intent';
import { readCreateJournal } from '../journal';

/** A fetch attempted this recently is not repeated for a Create. */
const RECENT_FETCH_SECONDS = 60;
/** A remote that does not answer delays a Create by no more than about this. */
const FETCH_TIMEOUT_MS = 10_000;

/**
 * Fetches before a new worktree that starts from a branch of the remote is reserved, so that it
 * starts from what the remote has now. Best effort: offline, or when the remote does not answer in
 * time, the Create starts from the last fetched state, and a project that cannot be read is refused
 * by the reservation. A Create already reserved has its commit pinned and fetches nothing.
 */
export async function fetchCreateBase(
  engine: SpecFlowEngine,
  operationId: string,
  intent: CreateClientIntent,
): Promise<void> {
  if (intent.target.kind !== 'new-worktree') {
    return;
  }

  try {
    const { policy } = await readProjectGitPolicy(engine.context);
    const { baseRef } = intent.target;
    const named = baseRef.kind === 'explicit' ? baseRef.value : policy.baseRef;
    const startsFromRemote =
      named === undefined
        ? policy.integrationTargetBranch !== undefined
        : remoteBranchOf(named) !== undefined;
    if (
      policy.enabled &&
      startsFromRemote &&
      (await readCreateJournal(engine.context, operationId)) === undefined
    ) {
      await fetchProjectRemote(engine, {
        ifOlderThanSeconds: RECENT_FETCH_SECONDS,
        timeoutMs: FETCH_TIMEOUT_MS,
      });
    }
  } catch {
    // The reservation reads the same facts and reports what is wrong with them.
  }
}
