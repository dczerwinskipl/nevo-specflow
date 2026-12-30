import { explainedRefusal, type CloseJournal } from '../model';
import type { ClosingHost, ClosingRequest } from './host';
import {
  goOn,
  isStep,
  moveTo,
  noAnswer,
  proposedOf,
  seeMerged,
  seeRemote,
  timeOf,
  wait,
  type ClosingWorld,
  type Step,
} from './step';

/**
 * A merge that somebody asked for at the host goes on after the change request is closed, and for a few
 * seconds the host calls it closed. Only a look after this time believes it.
 */
const CLOSED_AFTER_MS = 15_000;

/**
 * Starts to cancel a closing for `by`. Refused once the merge was asked for: it may have happened, and
 * writing `cancel-initiated` over the exact journal decides between the two when both start at once.
 */
export async function startCancel(
  world: ClosingWorld,
  journal: CloseJournal,
  by: string,
): Promise<Step> {
  switch (journal.stage) {
    case 'reserved':
      // Nothing of it is anywhere else.
      await world.journal.withdraw(journal);

      return { then: 'cancelled', journal };
    case 'archive-prepared':
    case 'request-initiated':
    case 'request-waiting':
      return goOn(
        await moveTo(world, journal, 'cancel-initiated', {
          ...proposedOf(journal.request!),
          startedBy: by,
        }),
      );
    case 'cancel-initiated':
      return goOn(journal);
    default:
      throw explainedRefusal(
        'CLOSE_ALREADY_MERGING',
        'The archive is being merged or is merged already, so the Close cannot be cancelled.',
      );
  }
}

/**
 * `cancel-initiated`: closes the change request and ends the closing once it surely is not merged. The
 * branch stays on the remote, and a change request that was merged after all closes the Specification.
 */
export async function finishCancel(world: ClosingWorld, journal: CloseJournal): Promise<Step> {
  const seen = await seeRemote(world, journal);
  if (isStep(seen)) {
    return seen;
  }

  const host = await world.port.host();
  if (!host.capabilities.changeRequests) {
    return end(world, journal);
  }

  const { branch, changeRequest, pushed, closedAt } = journal.request!;
  const answer = await host.requests(branch);
  if (!answer.ok) {
    return noAnswer(world, journal, answer);
  }

  const request = theOne(answer.value, changeRequest?.number);
  if (request?.state === 'merged') {
    // Without the archive in the integration branch the Specification is open, as before.
    return (await seeMerged(world, journal, request, seen)) ?? end(world, journal);
  }

  if (request?.state === 'open') {
    return close(world, journal, host, request);
  }

  if (request === undefined && pushed === undefined) {
    return end(world, journal);
  }

  // Closed, or not shown: one whose creation has no answer yet can still appear.
  if (closedAt === undefined) {
    return closed(world, journal);
  }

  return world.now() - Date.parse(closedAt) < CLOSED_AFTER_MS ? wait(journal) : end(world, journal);
}

/** The change request of the closing; without a known number one that is still open. */
const theOne = (
  requests: readonly ClosingRequest[],
  number: number | undefined,
): ClosingRequest | undefined =>
  number === undefined
    ? (requests.find(({ state }) => state === 'open') ??
      requests.find(({ state }) => state === 'merged'))
    : requests.find((request) => request.number === number);

async function close(
  world: ClosingWorld,
  journal: CloseJournal,
  host: ClosingHost,
  { number, headCommit }: ClosingRequest,
): Promise<Step> {
  const answer = await host.close({ number, headCommit });
  if (!answer.ok) {
    return noAnswer(world, journal, answer);
  }

  switch (answer.value) {
    case 'closed':
    case 'gone':
      return closed(world, journal);
    case 'merged':
      return goOn(journal);
    case 'other-commit':
    case 'unknown':
      return wait(journal);
  }
}

const closed = async (world: ClosingWorld, journal: CloseJournal): Promise<Step> =>
  wait(
    await moveTo(world, journal, 'cancel-initiated', {
      ...proposedOf(journal.request!),
      closedAt: timeOf(world),
    }),
  );

/** The ref goes first: without a journal nobody would find it. */
async function end(world: ClosingWorld, journal: CloseJournal): Promise<Step> {
  await world.repository.release();
  await world.journal.withdraw(journal);

  return { then: 'cancelled', journal };
}
