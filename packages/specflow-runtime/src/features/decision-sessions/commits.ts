import {
  flushDocumentCommits,
  resolveSpecificationForRead,
  type SpecFlowEngine,
} from '@nevo/specflow-engine';

import { AgentUnavailableError } from '../workflow';

/** A start waits no longer than this for the commits of its checkout. */
const COMMITS_WAIT_MS = 15_000;

/**
 * Has the commits made that hold the Specification's checkout, before a Session is opened: the claim of
 * its Turn waits for them too, but a commit that failed would refuse every start there.
 */
export async function commitsMade(engine: SpecFlowEngine, specId: string): Promise<void> {
  const specification = await resolveSpecificationForRead(engine, specId);
  if (specification.status !== 'available') {
    return;
  }

  const { workspaceId, workspaceRoot: root } = specification;
  const { remaining, timedOut } = await flushDocumentCommits(
    engine,
    { workspaceId, root },
    { waitCapMs: COMMITS_WAIT_MS },
  );
  if (remaining === undefined) {
    return;
  }

  // Changes that wait although nothing is being committed wait behind a commit that failed.
  const failed =
    remaining.cause === 'commit-failed' ||
    (!timedOut && remaining.operations?.some(({ kind }) => kind === 'document-change') === true);

  throw failed
    ? new AgentUnavailableError(
        { kind: 'unavailable', reason: 'owner-state-uncommitted' },
        'SpecFlow could not commit its changes in this checkout. Repair the failed commit, then start the agent again.',
      )
    : new AgentUnavailableError(
        { kind: 'unavailable', reason: 'checkout-busy' },
        'SpecFlow is still committing changes in this checkout.',
      );
}
