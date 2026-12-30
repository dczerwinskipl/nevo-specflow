import { gitPlanOf } from '../cleanup/plan';
import type { CloseBranchRequest, CloseJournal } from '../model';
import type { ClosingWorld } from './step';

/**
 * Closes the change request of the branch itself, which was still open when the closing started: its
 * work got into the integration branch another way. The Specification is closed already, so nothing
 * here stops the closing. Without an answer nothing is written, and the next look tries again.
 */
export async function closeBranchRequest(
  world: ClosingWorld,
  journal: CloseJournal,
): Promise<CloseJournal> {
  const { branchRequest } = journal.request!;
  if (branchRequest === undefined || branchRequest.outcome !== undefined) {
    return journal;
  }

  const outcome = await close(world, journal, branchRequest);

  return outcome === undefined
    ? journal
    : world.journal.publish(journal, settled(journal, branchRequest, outcome));
}

/** No later stage looks at it again: without an answer until now it is not known to be closed. */
export function settleBranchRequest(journal: CloseJournal): CloseJournal {
  const { branchRequest } = journal.request!;

  return branchRequest === undefined || branchRequest.outcome !== undefined
    ? journal
    : settled(journal, branchRequest, 'not-closed');
}

const settled = (
  journal: CloseJournal,
  branchRequest: CloseBranchRequest,
  outcome: NonNullable<CloseBranchRequest['outcome']>,
): CloseJournal => ({
  ...journal,
  request: { ...journal.request!, branchRequest: { ...branchRequest, outcome } },
});

/** `undefined`: it cannot be told now. */
async function close(
  world: ClosingWorld,
  journal: CloseJournal,
  { number, headCommit }: CloseBranchRequest,
): Promise<CloseBranchRequest['outcome']> {
  const { source, specId, targetBranch } = gitPlanOf(journal);
  const host = await world.port.host();
  if (
    !host.capabilities.changeRequests ||
    !(await world.port.mayClose(journal.request!.startedBy, specId))
  ) {
    return 'not-closed';
  }

  const read = await host.requests(source.branch);
  if (!read.ok) {
    return read.reason === 'silent' ? undefined : 'not-closed';
  }

  const request = read.value.find((candidate) => candidate.number === number);
  if (request?.state !== 'open') {
    return request === undefined ? 'not-closed' : 'closed';
  }

  if (request.base !== targetBranch) {
    return 'not-closed';
  }

  if (request.headCommit !== headCommit) {
    return 'new-commits';
  }

  await world.journal.confirm(journal);
  const sent = await host.close({ number, headCommit });
  if (!sent.ok) {
    return sent.reason === 'silent' ? undefined : 'not-closed';
  }

  switch (sent.value) {
    case 'closed':
    case 'merged':
    case 'gone':
      return 'closed';
    case 'other-commit':
      return 'new-commits';
    case 'unknown':
      return undefined;
  }
}
