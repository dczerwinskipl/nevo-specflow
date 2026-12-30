import { isDeepStrictEqual } from 'node:util';

import type { CloseArchiveRequest, CloseJournal, CloseStage, CloseStanding } from '../model';
import type { ClosingPort, ClosingRequest, HostAnswer } from './host';
import type { MainFolder } from './main-folder';
import type { ClosingRepository } from './repository';

/** Everything outside of one closing. */
export interface ClosingWorld {
  readonly port: ClosingPort;
  readonly repository: ClosingRepository;
  readonly mainFolder: MainFolder;
  readonly journal: {
    /** Replaces exactly `expected`; throws {@link JournalMovedError} when it is another one by now. */
    publish(expected: CloseJournal, next: CloseJournal): Promise<CloseJournal>;
    /** The same for a caller that holds the control lock. */
    publishUnderLock(expected: CloseJournal, next: CloseJournal): Promise<CloseJournal>;
    /** Deletes exactly `expected`, and with it everything the closing holds. */
    withdraw(expected: CloseJournal): Promise<void>;
    /** Throws {@link JournalMovedError} when it is another one by now, or none. */
    confirm(expected: CloseJournal): Promise<void>;
  };
  now(): number;
  /** When a person asked for this look: what was refused before is tried again at once. */
  readonly askedAt?: number;
}

/** Another call moved the closing on. Its journal is right, and this call has nothing more to do. */
export class JournalMovedError extends Error {}

export interface Step {
  /** `go-on`: the next stage can start now; `wait`: a later look goes on; `cancelled`: it is over. */
  readonly then: 'go-on' | 'wait' | 'cancelled';
  readonly journal: CloseJournal;
}

export const goOn = (journal: CloseJournal): Step => ({ then: 'go-on', journal });
export const wait = (journal: CloseJournal): Step => ({ then: 'wait', journal });
export const isStep = (value: object): value is Step => 'then' in value;

type Parts = Omit<
  Partial<CloseArchiveRequest>,
  'since' | 'archiveTree' | 'activeFiles' | 'branch' | 'branchRequest'
>;

/** What every stage still knows of the proposed archive, and of its merge once it is there. */
export const proposedOf = ({
  prepared,
  pushed,
  changeRequest,
  refusedMerge,
  merged,
}: CloseArchiveRequest): Parts => ({
  ...(prepared !== undefined ? { prepared } : {}),
  ...(pushed !== undefined ? { pushed } : {}),
  ...(changeRequest !== undefined ? { changeRequest } : {}),
  ...(refusedMerge !== undefined ? { refusedMerge } : {}),
  ...(merged !== undefined ? { merged } : {}),
});

/** Moves the closing to `stage` with exactly `parts`: what a stage does not name is over. */
export function moveTo(
  world: ClosingWorld,
  journal: CloseJournal,
  stage: CloseStage,
  parts: Parts,
): Promise<CloseJournal> {
  return world.journal.publish(journal, movedTo(journal, stage, parts));
}

export function movedTo(journal: CloseJournal, stage: CloseStage, parts: Parts): CloseJournal {
  const { startedAt, startedBy, since, archiveTree, activeFiles, branch, branchRequest } =
    journal.request!;

  return {
    ...journal,
    stage,
    request: {
      startedAt,
      startedBy,
      since,
      archiveTree,
      activeFiles,
      branch,
      ...(branchRequest !== undefined ? { branchRequest } : {}),
      ...parts,
    },
  };
}

/** Waits for a reason, which is written only when it is another one. */
export async function waitFor(
  world: ClosingWorld,
  journal: CloseJournal,
  standing: Omit<CloseStanding, 'at'>,
): Promise<Step> {
  const request = journal.request!;
  const before = request.standing;
  const next: CloseStanding = {
    ...standing,
    at:
      before?.kind === standing.kind && before.reason === standing.reason
        ? before.at
        : timeOf(world),
  };

  return wait(
    isDeepStrictEqual(before, next)
      ? journal
      : await world.journal.publish(journal, {
          ...journal,
          request: { ...request, standing: next },
        }),
  );
}

export const timeOf = (world: ClosingWorld): string => new Date(world.now()).toISOString();

/** Beyond it the host is said not to answer. */
const FAILED_LOOKS_COUNTED = 3;

/**
 * A look without an answer. What was known stays, with the number of such looks; only what no later
 * look can change by itself is said at once.
 */
export function noAnswer(
  world: ClosingWorld,
  journal: CloseJournal,
  { reason, retryAt }: Omit<Extract<HostAnswer<never>, { readonly ok: false }>, 'ok'>,
): Promise<Step> {
  const later = retryAt !== undefined ? { retryAt } : {};
  if (reason !== 'silent') {
    return waitFor(world, journal, { kind: reason, ...later });
  }

  const {
    at: _at,
    retryAt: _retryAt,
    failedLooks = 0,
    ...known
  } = journal.request!.standing ?? {
    at: '',
    kind: 'host-silent' as const,
  };

  return waitFor(world, journal, {
    ...known,
    failedLooks: Math.min(failedLooks + 1, FAILED_LOOKS_COUNTED),
    ...later,
  });
}

export interface SeenRemote {
  readonly main: string;
  readonly head?: string;
}

/**
 * The remote as of a fetch made now. When its integration branch has the archive, by whatever way, the
 * Specification is closed, and that is written before anything else is looked at.
 */
export async function seeRemote(
  world: ClosingWorld,
  journal: CloseJournal,
): Promise<SeenRemote | Step> {
  const fetched = await world.repository.fetch();
  if (!fetched.ok) {
    return notFetched(world, journal, fetched.reason);
  }

  const commit = await world.repository.findArchive(fetched.main);

  return commit === undefined
    ? fetched
    : goOn(
        await moveTo(world, journal, 'merge-confirmed', {
          ...proposedOf(journal.request!),
          merged: { commit, at: timeOf(world) },
        }),
      );
}

export function notFetched(
  world: ClosingWorld,
  journal: CloseJournal,
  reason: Extract<
    Awaited<ReturnType<ClosingRepository['fetch']>>,
    { readonly ok: false }
  >['reason'],
): Promise<Step> {
  switch (reason) {
    case 'auth':
    case 'no-remote':
    case 'no-integration-branch':
      return waitFor(world, journal, { kind: 'not-fetched', reason });
    case 'unreachable':
    case 'timeout':
    case 'other':
      return noAnswer(world, journal, { reason: 'silent' });
  }
}

/**
 * Asked right before anything is sent: a Step when the person who closes has no right to it any more.
 * A process that was held up here must not send for a closing that another one has moved on or ended.
 */
export async function mayNotSend(
  world: ClosingWorld,
  journal: CloseJournal,
): Promise<Step | undefined> {
  if (!(await world.port.mayClose(journal.request!.startedBy, journal.plan.specId))) {
    return waitFor(world, journal, { kind: 'not-allowed' });
  }

  await world.journal.confirm(journal);

  return undefined;
}

/**
 * How long a merge the host tells of may be missing in the integration branch. After it the branch was
 * rewritten or the host is wrong, and the closing counts it as not merged.
 */
const MERGE_ARRIVES_MS = 10 * 60_000;

/** {@link seeMerged} has waited for the merge long enough. */
export const neverArrived = (world: ClosingWorld, { request }: CloseJournal): boolean =>
  request?.standing?.kind === 'merge-not-in-main' &&
  world.now() - Date.parse(request.standing.at) >= MERGE_ARRIVES_MS;

/**
 * A change request the host calls merged, while {@link seeRemote} did not find the archive: the fetch
 * was made before the merge, or what was merged does not archive the Specification (`undefined`).
 */
export async function seeMerged(
  world: ClosingWorld,
  journal: CloseJournal,
  { mergeCommit }: ClosingRequest,
  { main }: SeenRemote,
): Promise<Step | undefined> {
  const isIn = async (commit: string) =>
    mergeCommit !== undefined && (await world.repository.contains(commit, mergeCommit));
  if (await isIn(main)) {
    return undefined;
  }

  const seen = await seeRemote(world, journal);
  if (isStep(seen)) {
    return seen;
  }

  return (await isIn(seen.main))
    ? undefined
    : waitFor(world, journal, { kind: 'merge-not-in-main' });
}
