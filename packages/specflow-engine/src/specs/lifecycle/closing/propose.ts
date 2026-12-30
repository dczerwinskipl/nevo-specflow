/** The archive on its way to the host: the commit, its branch there, and the change request. */
import type { CloseJournal, CloseStanding } from '../model';
import type { ClosingHost, ClosingRequest, HostAnswer } from './host';
import {
  goOn,
  isStep,
  mayNotSend,
  moveTo,
  noAnswer,
  notFetched,
  proposedOf,
  seeRemote,
  timeOf,
  waitFor,
  type ClosingWorld,
  type SeenRemote,
  type Step,
} from './step';

/** What the host or a hook refused is asked for again after this time, or when a person asks. */
const ASK_AGAIN_MS = 10 * 60_000;

/** Whether what was refused at `time` waits: nobody asks for it again at every look. */
export const isTooSoonAfter = (world: ClosingWorld, time: string): boolean => {
  const at = Date.parse(time);

  return world.now() - at < ASK_AGAIN_MS && !(world.askedAt !== undefined && world.askedAt > at);
};

const wasJustRefused = (
  world: ClosingWorld,
  { request }: CloseJournal,
  kind: CloseStanding['kind'],
): boolean => request?.standing?.kind === kind && isTooSoonAfter(world, request.standing.at);

/** Waits after a refusal that came now, which also counts as a new one of the same kind. */
export async function refused(
  world: ClosingWorld,
  journal: CloseJournal,
  standing: Omit<CloseStanding, 'at'>,
): Promise<Step> {
  return {
    then: 'wait',
    journal: await moveTo(world, journal, journal.stage, {
      ...proposedOf(journal.request!),
      standing: { ...standing, at: timeOf(world) },
    }),
  };
}

/** `reserved`: the commit is made on the integration branch the closing started with. */
export async function prepareFirst(world: ClosingWorld, journal: CloseJournal): Promise<Step> {
  const base = journal.request!.since;
  const commit = await world.repository.prepare({ base });

  return goOn(await moveTo(world, journal, 'archive-prepared', { prepared: { commit, base } }));
}

/**
 * The archive on what the integration branch is now, after the commit the change request has: the
 * branch goes forward, and no push is ever forced.
 */
export async function prepareAgain(
  world: ClosingWorld,
  journal: CloseJournal,
  { main, head }: Required<SeenRemote>,
): Promise<Step> {
  const commit = await world.repository.prepare({ base: main, previous: head });

  return goOn(
    await moveTo(world, journal, 'archive-prepared', {
      ...proposedOf(journal.request!),
      prepared: { commit, base: main },
      pushed: head,
    }),
  );
}

/** `archive-prepared`: brings the commit to the remote, unless it is there. */
export async function pushPrepared(world: ClosingWorld, journal: CloseJournal): Promise<Step> {
  const { repository } = world;
  const seen = await seeRemote(world, journal);
  if (isStep(seen)) {
    return seen;
  }

  if ((await repository.onMain(seen.main)) !== 'to-archive') {
    return waitFor(world, journal, { kind: 'specification-changed-in-main' });
  }

  const { prepared, pushed, changeRequest } = journal.request!;
  const { commit } = prepared!;
  const isThere = async ({ head }: SeenRemote) =>
    head !== undefined && (await repository.contains(head, commit));
  const arrived = async () =>
    goOn(
      await moveTo(
        world,
        journal,
        changeRequest === undefined ? 'request-initiated' : 'request-waiting',
        { ...proposedOf(journal.request!), pushed: commit },
      ),
    );
  await world.journal.confirm(journal);
  await repository.keep(commit);
  if (await isThere(seen)) {
    return arrived();
  }

  if (wasJustRefused(world, journal, 'push-refused')) {
    return { then: 'wait', journal };
  }

  const refusal = await mayNotSend(world, journal);
  if (refusal !== undefined) {
    return refusal;
  }

  const result = await repository.push(commit);
  switch (result.kind) {
    case 'pushed':
      return arrived();
    case 'refused':
      return refused(world, journal, {
        kind: 'push-refused',
        reason: result.by,
        ...('detail' in result ? { detail: result.detail } : {}),
      });
    case 'non-fast-forward':
      // Somebody pushed there. With a commit known to be right, the next look judges the new one.
      return pushed === undefined
        ? waitFor(world, journal, { kind: 'other-changes' })
        : goOn(
            await moveTo(world, journal, 'request-waiting', {
              ...proposedOf(journal.request!),
            }),
          );
    case 'failed': {
      // It may have arrived.
      const again = await repository.fetch();

      return again.ok && (await isThere(again))
        ? arrived()
        : notFetched(world, journal, again.ok ? result.failure.kind : again.reason);
    }
  }
}

/** `request-initiated`: finds the change request of the branch, and opens one only when there is none. */
export async function openRequest(world: ClosingWorld, journal: CloseJournal): Promise<Step> {
  // Somebody can have merged the branch by hand while the host opened nothing.
  const seen = await seeRemote(world, journal);
  if (isStep(seen)) {
    return seen;
  }

  const { request, plan } = journal;
  const { branch } = request!;
  const base = plan.targetBranch!;
  const host = await world.port.host();
  const parts = proposedOf(request!);
  if (!host.capabilities.changeRequests) {
    return goOn(await moveTo(world, journal, 'request-waiting', parts));
  }

  const found = async (): Promise<Step | undefined> => {
    const answer = await requestInto(host, branch, base);
    if (!answer.ok) {
      return noAnswer(world, journal, answer);
    }

    return answer.value && opened(answer.value);
  };

  const opened = async ({ number, url }: Pick<ClosingRequest, 'number' | 'url'>) =>
    goOn(
      await moveTo(world, journal, 'request-waiting', {
        ...parts,
        changeRequest: { number, url },
      }),
    );
  const before = await found();
  if (before !== undefined) {
    return before;
  }

  if (wasJustRefused(world, journal, 'request-refused')) {
    return { then: 'wait', journal };
  }

  const refusal = await mayNotSend(world, journal);
  if (refusal !== undefined) {
    return refusal;
  }

  const answer = await host.create({ branch, base, ...textsOf(plan.slug) });
  if (!answer.ok) {
    return noAnswer(world, journal, answer);
  }

  switch (answer.value.outcome) {
    case 'created':
      return opened(answer.value);
    case 'refused':
      return refused(world, journal, { kind: 'request-refused', reason: answer.value.reason });
    case 'exists':
    case 'unknown':
      // The host may show it only later; a later look asks for it again before anything is sent.
      return (await found()) ?? noAnswer(world, journal, { reason: 'silent' });
  }
}

/** The change request of the branch into `base` that counts: the open one, else the merged or last one. */
async function requestInto(
  host: ClosingHost,
  branch: string,
  base: string,
): Promise<HostAnswer<ClosingRequest | undefined>> {
  const answer = await host.requests(branch);
  if (!answer.ok) {
    return answer;
  }

  const into = answer.value.filter((request) => request.base === base);

  return {
    ok: true,
    value:
      into.find(({ state }) => state === 'open') ??
      into.find(({ state }) => state === 'merged') ??
      into[0],
  };
}

const textsOf = (slug: string) => ({
  title: `archive(spec): ${slug}`,
  description: [
    `Moves the finished Specification \`${slug}\` to \`specs/archive/\` and changes nothing else.`,
    'SpecFlow opened it to close the Specification. It merges it once CI has passed and the other rules of the repository are met.',
  ].join('\n\n'),
});
