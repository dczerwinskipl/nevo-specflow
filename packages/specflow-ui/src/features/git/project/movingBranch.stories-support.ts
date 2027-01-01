import type {
  BranchPullResult,
  BranchRemoteState,
  ChangeRequest,
  CloseChangeRequestResult,
  RepositoryBranchUpdateResult,
  RepositoryBranchWorktree,
} from '@nevo/specflow-contracts/specs';
import { newPullRequest, squashMessage } from '../change-requests/changeRequests.stories-support';
import type { BranchUpdateApi } from '../branch-update/api';
import type { BranchRemoteApi, ChangeRequestsApi } from '../read-model';
import type { PageState } from '../repository/pageStates.stories-support';
import {
  HEAD,
  chain,
  comparisonOf,
  mergeOf,
  minutesAgo,
  previewOf,
  pullOf,
  remoteOf,
  shaOf,
  statusOf,
} from '../repository/reads.stories-support';

/*
 * What the commands on a branch by its name leave behind: the Runtime with one branch in memory, which
 * the reads are answered from.
 */

export interface BranchNow {
  readonly reads: PageState;
  readonly checkout: RepositoryBranchWorktree;
}

export type BranchCommand = 'push' | 'pull' | 'update' | 'create' | 'ready' | 'merge' | 'close';

/** An answer that is no error: the command did nothing, or (`happened`) nobody knows that it did. */
class Said {
  constructor(
    readonly answer: RepositoryBranchUpdateResult | CloseChangeRequestResult,
    readonly happened: boolean,
  ) {}
}

export const says = (answer: Said['answer'], { happened = false } = {}): Said =>
  new Said(answer, happened);

/** What the next command of a kind fails with, or says ({@link says}). */
export type Refusals = Partial<Record<BranchCommand, unknown>>;

type Remote = Extract<BranchRemoteState, { remote: { name: string } }>;

const remoteIn = ({ remote }: PageState): Remote => {
  if (!remote?.remote) {
    throw new Error('The project of this state has no remote');
  }

  return remote;
};

const withRequests = (
  reads: PageState,
  change: (requests: Extract<PageState['requests'], { status: 'available' }>) => object,
): PageState =>
  reads.requests?.status === 'available'
    ? { ...reads, requests: { ...reads.requests, ...change(reads.requests) } }
    : reads;

const withOpenPull = (reads: PageState, change: (pull: ChangeRequest) => ChangeRequest) =>
  withRequests(reads, ({ changeRequests }) => ({
    changeRequests: changeRequests.map((pull) => (pull.state === 'open' ? change(pull) : pull)),
  }));

/** The remote has the branch at the commit that is here. */
const level = (reads: PageState, head: string): PageState => {
  const remote = remoteIn(reads);

  return {
    ...reads,
    remote: {
      ...remote,
      branch: {
        name: remote.branch!.name,
        head,
        remoteHead: head,
        state: 'in-sync',
        ahead: 0,
        outgoing: { code: 0, records: 0, commits: [] },
        incoming: { total: 0, commits: [] },
      },
    },
  };
};

/** The host begins to check the new commit. */
const pushed = (reads: PageState): PageState =>
  withOpenPull(level(reads, HEAD), ({ merge: _merge, ...pull }) => ({
    ...pull,
    headCommit: HEAD,
    headline: 'ci-running',
    ci: { result: 'running', required: true, passed: 0, total: 5 },
  }));

const pulled = ({ reads, checkout }: BranchNow): BranchNow => {
  const head = remoteIn(reads).branch!.remoteHead!;
  const { status, comparison } = reads;

  return {
    reads: {
      ...level(reads, head),
      status:
        status?.kind === 'preview' ? { ...status, preview: { ...status.preview, head } } : status,
      comparison: comparison && { ...comparison, head },
    },
    checkout: checkout.state === 'present' && checkout.head ? { ...checkout, head } : checkout,
  };
};

/** Squashed into `main`: a commit that the branch does not have. */
const merged = (reads: PageState): PageState => {
  const commits = reads.comparison?.commits.total ?? 0;
  const pull =
    reads.requests?.status === 'available'
      ? reads.requests.changeRequests.find(({ state }) => state === 'open')
      : undefined;

  return withRequests(
    {
      ...withOpenPull(reads, ({ merge: _merge, headline: _headline, ...one }) => ({
        ...one,
        state: 'merged',
        endedAt: minutesAgo(0),
      })),
      status: statusOf(previewOf({ ahead: commits, behind: 1 })),
      comparison: comparisonOf({
        commits: {
          total: commits,
          merged: [{ reference: pull?.reference ?? '#80', count: commits }],
          rest: 0,
        },
        integration: { state: 'integrated' },
      }),
      lists: { ...reads.lists, incoming: chain(1) },
    },
    () => ({ create: 'nothing-new' }),
  );
};

const UPDATED = shaOf('merge of main');

/** With a merge commit of `main`, which is only here. */
const updated = ({ reads, checkout }: BranchNow): BranchNow => {
  const { status, comparison, lists } = reads;
  const preview = status?.kind === 'preview' ? status.preview : undefined;
  const ahead = (preview?.relation?.ahead ?? 0) + 1;
  const { branch, ...remote } = remoteIn(reads);
  const sent = branch?.outgoing.code ?? 0;
  const merge = {
    ...chain(1, {
      head: UPDATED,
      base: preview?.head ?? HEAD,
      subject: () => `Merge branch 'main' into ${branch?.name ?? ''}`,
    })[0]!,
    merge: true,
  };
  const outgoing = [merge, ...(lists?.outgoing ?? [])];

  return {
    reads: {
      ...reads,
      status: statusOf(previewOf({ ahead, head: UPDATED, fingerprint: '2'.repeat(64) })),
      incoming: undefined,
      lists: { ...lists, incoming: [], outgoing },
      comparison: comparison && {
        ...comparison,
        head: UPDATED,
        conflicts: { state: 'none' },
        commits: { ...comparison.commits, total: ahead },
      },
      remote: {
        ...remote,
        branch: {
          ...remoteOf({ unpushed: outgoing }).branch!,
          ...branch,
          head: UPDATED,
          state: branch?.state === 'unpublished' ? 'unpublished' : 'to-push',
          ahead: sent + 1,
          outgoing: { code: sent + 1, records: 0, commits: outgoing.slice(0, 20) },
        },
      },
    },
    checkout:
      checkout.state === 'present' && checkout.head ? { ...checkout, head: UPDATED } : checkout,
  };
};

/** On the host, without a merge. */
const closed = (reads: PageState): PageState =>
  withRequests(
    withOpenPull(
      reads,
      ({ merge: _merge, headline: _headline, integrated: _integrated, ...one }) => ({
        ...one,
        state: 'closed',
        endedAt: minutesAgo(0),
      }),
    ),
    () => ({ create: 'nothing-new' }),
  );

const TITLE = 'feat(booking): kalendarz z widokiem dnia i tygodnia';

/** The commands of the branch `name`, each of which changes what the reads say from then on. */
export function movingBranch(name: string, start: BranchNow, refusals: Refusals = {}) {
  let now = start;
  const left: Refusals = { ...refusals };
  /** The answer of `command`, unless it is refused now. */
  const run = <Answer>(command: BranchCommand, answer: () => Answer): Promise<Answer> => {
    const refusal = left[command];
    if (refusal === undefined) {
      return Promise.resolve(answer());
    }

    delete left[command];
    if (refusal instanceof Said) {
      if (refusal.happened) {
        answer();
      }

      return Promise.resolve(refusal.answer as Answer);
    }

    return Promise.reject(refusal as Error);
  };

  const requests = () => {
    const { requests: read } = now.reads;
    if (read?.status !== 'available') {
      throw new Error('The project of this state has no host');
    }

    return read;
  };

  const one = (number: number) =>
    requests().changeRequests.find((candidate) => candidate.number === number);
  const change = (reads: PageState) => {
    now = { ...now, reads };
  };

  const remote = {
    push: (_ref, { head }) =>
      run('push', () => {
        change(pushed(now.reads));

        return { pushed: true, commit: head, state: remoteIn(now.reads) };
      }),
    pull: (_ref, { head }) =>
      run('pull', (): BranchPullResult => {
        now = pulled(now);
        const state = remoteIn(now.reads);

        return { result: { moved: true, from: head, to: state.branch!.head }, state };
      }),
  } satisfies Partial<BranchRemoteApi>;

  const host = {
    details: (_ref, number) => {
      const { status, provider } = requests();
      // Only the list says that it is in the integration branch.
      const { integrated: _integrated, ...found } = one(number) ?? {};

      return Promise.resolve({
        status,
        provider,
        readAt: minutesAgo(0),
        ...('number' in found ? { changeRequest: found } : {}),
      });
    },
    form: () => {
      const { create, provider } = requests();
      const { branch } = remoteIn(now.reads);
      const { form, ...answer } = newPullRequest(
        branch?.state === 'unpublished'
          ? { kind: 'new-branch', commits: branch.outgoing.code }
          : branch?.state === 'to-push'
            ? { kind: 'commits', commits: branch.outgoing.code }
            : undefined,
        { provider },
      );

      return Promise.resolve({
        status: answer.status,
        provider,
        ...(create ? { create } : {}),
        ...(create === 'available'
          ? { form: { ...form!, branch: name, head: HEAD, title: TITLE } }
          : {}),
      });
    },
    creationStage: (_ref, operationId) => Promise.resolve({ operationId, stage: 'creating' }),
    create: (_ref, { title, draft, push }) =>
      run('create', () => {
        const { url, number, reference } = pullOf();
        change(
          withRequests(
            push ? level(now.reads, HEAD) : now.reads,
            ({ create: _create, changeRequests }) => ({
              create: undefined,
              changeRequests: [
                pullOf({
                  title,
                  draft,
                  openedAt: minutesAgo(0),
                  commits: now.reads.comparison?.commits.total ?? 0,
                  headline: 'ci-running',
                  ci: { result: 'running', required: true, passed: 0, total: 5 },
                }),
                ...changeRequests,
              ],
            }),
          ),
        );

        return {
          result: 'created' as const,
          pushed: push !== undefined,
          changeRequest: { number, reference, title, url },
        };
      }),
    squashMessage: (_ref, number) => Promise.resolve(squashMessage(one(number))),
    markReady: () =>
      run('ready', () => {
        change(
          withOpenPull(now.reads, ({ merge, ...pull }) => {
            const blockers = (merge?.blockers ?? []).filter(({ kind }) => kind !== 'draft');

            return {
              ...pull,
              draft: false,
              headline: blockers.length > 0 ? 'review' : 'ready',
              merge: mergeOf(blockers.length > 0 ? 'blocked' : 'ready', { blockers }),
            };
          }),
        );

        return { result: 'ready' as const };
      }),
    merge: () =>
      run('merge', () => {
        change(merged(now.reads));

        return { result: 'merged' as const };
      }),
    close: () =>
      run('close', () => {
        change(closed(now.reads));

        return { result: 'closed' as const };
      }),
  } satisfies Partial<ChangeRequestsApi>;

  const updates = {
    updateByName: () =>
      run('update', () => {
        const from = remoteIn(now.reads).branch!.head;
        now = updated(now);

        return { updated: true as const, from, to: UPDATED };
      }),
  } satisfies Partial<BranchUpdateApi>;

  return {
    now: () => now,
    /** The pull of the project's integration branch, on the page of that branch. */
    pullMain: () => {
      const state = remoteIn(now.reads);
      if (state.integration) {
        now = pulled(now);
        change({
          ...now.reads,
          remote: {
            ...remoteIn(now.reads),
            integration: { ...state.integration, local: { ahead: 0, behind: 0 } },
          },
          status: statusOf(previewOf({ ahead: 0 }), false),
        });
      }
    },
    remote,
    host,
    updates,
  };
}
