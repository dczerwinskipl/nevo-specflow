/** The looks at a proposed archive until the integration branch has it, and its merge. */
import type { CloseArchiveRequest, CloseJournal } from '../model';
import type { ClosingHost, ClosingRequest, HostAnswer } from './host';
import { isQuiet, mergeWaitsFor } from './merge-gate';
import { isTooSoonAfter, prepareAgain } from './propose';
import {
  goOn,
  isStep,
  mayNotSend,
  moveTo,
  neverArrived,
  noAnswer,
  proposedOf,
  seeMerged,
  seeRemote,
  timeOf,
  wait,
  waitFor,
  type ClosingWorld,
  type SeenRemote,
  type Step,
} from './step';

/**
 * How long a merge that was asked for may still run without a sign of it at the host. After it the
 * closing can be cancelled again, and a new merge waits like after a refusal.
 */
const MERGE_RUNS_MS = 60_000;

/** `request-waiting`: judges the change request as it is now, and merges it when all of it is right. */
export async function lookAtRequest(world: ClosingWorld, journal: CloseJournal): Promise<Step> {
  const seen = await seeRemote(world, journal);
  if (isStep(seen)) {
    return seen;
  }

  const { changeRequest } = journal.request!;
  const host = await world.port.host();
  if (!host.capabilities.changeRequests) {
    return (
      (seen.head === undefined
        ? await waitFor(world, journal, { kind: 'request-closed' })
        : await judge(world, journal, { ...seen, head: seen.head })) ??
      waitFor(world, journal, { kind: 'merge-by-hand' })
    );
  }

  if (changeRequest === undefined) {
    // The host could not be asked before, and now it can.
    return goOn(await moveTo(world, journal, 'request-initiated', proposedOf(journal.request!)));
  }

  const answer = await requestNow(host, journal);
  if (!answer.ok) {
    return noAnswer(world, journal, answer);
  }

  const request = answer.value;
  if (request === undefined) {
    return noAnswer(world, journal, { reason: 'silent' });
  }

  if (request.base !== journal.plan.targetBranch) {
    return waitFor(world, journal, { kind: 'other-base' });
  }

  if (request.state === 'merged') {
    return (
      (await seeMerged(world, journal, request, seen)) ??
      waitFor(world, journal, { kind: 'other-changes' })
    );
  }

  if (request.state === 'closed') {
    return waitFor(world, journal, { kind: 'request-closed' });
  }

  if (seen.head !== request.headCommit) {
    // The two were read around a push. Only one and the same commit is judged and merged.
    return wait(journal);
  }

  return (
    (await judge(world, journal, { ...seen, head: seen.head })) ??
    mergeWhenReady(world, journal, host, request, { ...seen, head: seen.head })
  );
}

/**
 * Whether the head of the branch may become a part of the integration branch: `undefined`, it holds the
 * archive and nothing else, and is the commit recorded as `pushed`.
 */
async function judge(
  world: ClosingWorld,
  journal: CloseJournal,
  seen: Required<SeenRemote>,
): Promise<Step | undefined> {
  const { repository } = world;
  const { main, head } = seen;
  const request = journal.request!;
  if (!(await repository.isSourceUnchanged())) {
    return waitFor(world, journal, { kind: 'files-changed' });
  }

  if ((await repository.onMain(main)) !== 'to-archive') {
    return waitFor(world, journal, { kind: 'specification-changed-in-main' });
  }

  const isKnown = head === request.pushed;
  if (await repository.holdsOnlyArchive({ main, head, judged: request.pushed })) {
    // Made by the host, which took the integration branch in ("Update branch").
    return isKnown
      ? undefined
      : goOn(
          await moveTo(world, journal, 'request-waiting', {
            ...proposedOf(request),
            pushed: head,
            ...(request.standing !== undefined ? { standing: request.standing } : {}),
          }),
        );
  }

  // Right on an older integration branch, and wrong on this one: the archive has to be made on it.
  const wasRight =
    isKnown || (await repository.heldOnlyArchive({ main, head, judged: request.pushed }));

  return wasRight && !(await repository.contains(head, main))
    ? prepareAgain(world, journal, seen)
    : waitFor(world, journal, { kind: 'other-changes' });
}

/**
 * Writes since when the checks are quiet, or that they are not any more. A restart does not start the
 * time anew; a clock that was set back does, because the time would be in the future. So does a check
 * that waits: the time without any check is counted on its own.
 */
async function noteQuiet(
  world: ClosingWorld,
  journal: CloseJournal,
  { ci }: ClosingRequest,
): Promise<CloseJournal> {
  const { quiet, ...request } = journal.request!;
  if (!isQuiet(ci)) {
    return quiet === undefined ? journal : world.journal.publish(journal, { ...journal, request });
  }

  if (quiet?.ci === ci && Date.parse(quiet.since) <= world.now()) {
    return journal;
  }

  return world.journal.publish(journal, {
    ...journal,
    request: { ...request, quiet: { ci, since: timeOf(world) } },
  });
}

async function mergeWhenReady(
  world: ClosingWorld,
  before: CloseJournal,
  host: ClosingHost,
  request: ClosingRequest,
  seen: Required<SeenRemote>,
): Promise<Step> {
  const journal = await noteQuiet(world, before, request);
  const { quiet } = journal.request!;
  const quietMs = quiet === undefined ? 0 : world.now() - Date.parse(quiet.since);
  const waitsFor = mergeWaitsFor(request, host.capabilities, quietMs);
  if (waitsFor === 'update') {
    // With everything of the integration branch in it, the host has not looked again yet.
    return (await world.repository.contains(seen.head, seen.main))
      ? waitFor(world, journal, { kind: 'ci-running' })
      : prepareAgain(world, journal, seen);
  }

  if (waitsFor !== undefined) {
    return waitFor(world, journal, { kind: waitsFor });
  }

  // Kept apart from the standing, which says something else as soon as the host works it out again.
  const { refusedMerge } = journal.request!;
  if (refusedMerge?.headCommit === seen.head && isTooSoonAfter(world, refusedMerge.at)) {
    return waitFor(world, journal, { kind: 'merge-refused', reason: refusedMerge.reason });
  }

  const refusal = await mayNotSend(world, journal);
  if (refusal !== undefined) {
    return refusal;
  }

  // Written first: from here on nobody can cancel, and no other call sends it too.
  const parts = proposedOf(journal.request!);
  const stillQuiet = quiet !== undefined ? { quiet } : {};
  const asked = await moveTo(world, journal, 'merge-initiated', {
    ...parts,
    ...stillQuiet,
    merge: { headCommit: seen.head, startedAt: timeOf(world) },
  });
  const answer = await host.merge({
    number: request.number,
    branch: journal.request!.branch,
    base: request.base,
    headCommit: seen.head,
    ...(request.merge?.state === 'unchecked' ? { withoutChecks: true } : {}),
  });
  if (!answer.ok) {
    const again = await moveTo(world, asked, 'request-waiting', { ...parts, ...stillQuiet });

    return noAnswer(world, again, answer);
  }

  if (answer.value.outcome === 'stale') {
    // Without the time so far: whatever there is now gets its own.
    return goOn(await moveTo(world, asked, 'request-waiting', parts));
  }

  if (answer.value.outcome === 'refused') {
    // The next look says why, when the change request shows it.
    return mergeRefused(world, asked, answer.value.reason);
  }

  return goOn(asked);
}

async function mergeRefused(
  world: ClosingWorld,
  journal: CloseJournal,
  reason: NonNullable<CloseArchiveRequest['refusedMerge']>['reason'],
): Promise<Step> {
  const { merge, quiet } = journal.request!;
  const { headCommit } = merge!;
  const at = timeOf(world);

  return goOn(
    await moveTo(world, journal, 'request-waiting', {
      ...proposedOf(journal.request!),
      ...(quiet !== undefined ? { quiet } : {}),
      refusedMerge: { headCommit, at, reason },
      standing: { kind: 'merge-refused', reason, at },
    }),
  );
}

/**
 * `merge-initiated`: finds out what became of the merge. While it runs the host can call the change
 * request open or closed, so neither is an end, and nothing is sent.
 */
export async function lookAtMerge(world: ClosingWorld, journal: CloseJournal): Promise<Step> {
  const seen = await seeRemote(world, journal);
  if (isStep(seen)) {
    return seen;
  }

  const host = await world.port.host();
  if (host.capabilities.changeRequests) {
    const answer = await requestNow(host, journal);
    if (!answer.ok) {
      return noAnswer(world, journal, answer);
    }

    const request = answer.value;
    if (request?.state === 'merged') {
      const isElsewhere = request.base !== journal.plan.targetBranch;
      const missing = isElsewhere ? undefined : await seeMerged(world, journal, request, seen);
      if (missing !== undefined && !neverArrived(world, missing.journal)) {
        return missing;
      }

      // It is not the archive in the integration branch, and the next look says what it is.
      const known = missing?.journal ?? journal;
      const { standing } = known.request!;

      return goOn(
        await moveTo(world, known, 'request-waiting', {
          ...proposedOf(known.request!),
          ...(standing !== undefined ? { standing } : {}),
        }),
      );
    }

    if (request?.state === 'open' && request.merge?.state === 'underway') {
      return wait(journal);
    }
  }

  return world.now() - Date.parse(journal.request!.merge!.startedAt) < MERGE_RUNS_MS
    ? wait(journal)
    : mergeRefused(world, journal, 'not-confirmed');
}

/** The change request of the closing as the host has it now; `undefined`: the host does not show it. */
export async function requestNow(
  host: ClosingHost,
  { request }: CloseJournal,
): Promise<HostAnswer<ClosingRequest | undefined>> {
  const { branch, changeRequest } = request!;
  const answer = await host.requests(branch);

  return answer.ok
    ? { ok: true, value: answer.value.find(({ number }) => number === changeRequest?.number) }
    : answer;
}
