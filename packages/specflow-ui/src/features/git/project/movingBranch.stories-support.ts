import type {
  BranchPullResult,
  BranchRemoteState,
  ChangeRequest,
  RepositoryBranchWorktree,
} from '@nevo/specflow-contracts/specs';
import { newPullRequest, squashMessage } from '../change-requests/changeRequests.stories-support';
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

export type BranchCommand = 'push' | 'pull' | 'create' | 'ready' | 'merge';
/** What the next command of a kind fails with. */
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
      const found = one(number);

      return Promise.resolve({
        status,
        provider,
        readAt: minutesAgo(0),
        ...(found ? { changeRequest: found } : {}),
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
  } satisfies Partial<ChangeRequestsApi>;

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
  };
}
