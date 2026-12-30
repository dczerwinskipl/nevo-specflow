import { useState } from 'react';
import type { Message } from '../../../i18n/message';
import { branchUpdateKeys, useAwaitedRead } from '../read-model';
import {
  isStale,
  needsPublish,
  pullErrorNotice,
  pullNotice,
  pushNotice,
  replacedByFetch,
  type RemoteNotice,
} from './outcomes';
import { useBranchPush, useFetchFromRemote, usePulls, useRemoteState } from './queries';
import { fetchFailure, localIntegration, remoteRow, type RemoteState } from './remoteView';

/** What was sent last from this page: the host needs a moment until it says the same. */
export interface SentCommits {
  readonly head: string;
  readonly count: number;
  readonly at: number;
}

/** The project's local integration branch, behind the remote's or with commits of its own. */
export interface LocalIntegration {
  readonly branch: string;
  readonly behind: number;
  readonly hasOwn: boolean;
  readonly isPulling: boolean;
  /** Absent where it cannot be pulled. */
  readonly onPull?: (() => void) | undefined;
  readonly notice?: RemoteNotice | undefined;
}

export interface RemoteActions {
  readonly state: RemoteState;
  readonly running: 'push' | 'pull' | undefined;
  readonly push: () => void;
  readonly pull: () => void;
  /** Why the last push or pull did nothing, while it is still true. */
  readonly pushNotice?: RemoteNotice | undefined;
  readonly pullNotice?: RemoteNotice | undefined;
  readonly sent?: SentCommits | undefined;
  readonly fetch: {
    /** Absent without the right to fetch. */
    readonly run?: (() => void) | undefined;
    readonly isRunning: boolean;
    /** The fetch the page makes on its own. */
    readonly isRefreshing: boolean;
    readonly at?: string | undefined;
    readonly failure?:
      | { readonly text: Message; readonly detail?: string | undefined; readonly isSignIn: boolean }
      | undefined;
  };
  readonly local?: LocalIntegration | undefined;
  readonly firstPush: {
    readonly isOpen: boolean;
    readonly onCancel: () => void;
    readonly onConfirm: () => void;
  };
}

/**
 * What the Repository page does with the Git remote (ADR 0044): fetches when it opens and on focus,
 * pushes and pulls. `undefined` without a remote. `isPaused`: a dialog of the page asks about the
 * branch as it is, so nothing is fetched under it.
 */
export function useRemoteActions(
  specId: string,
  { isPaused }: { readonly isPaused: boolean },
): RemoteActions | undefined {
  const state = useRemoteState(specId);
  const awaited = useAwaitedRead(specId, branchUpdateKeys.remote(specId));
  const [isPublishing, setPublishing] = useState(false);
  const [sent, setSent] = useState<SentCommits | undefined>(undefined);
  const row = state && remoteRow(state);
  const isFirstPush = row?.action === 'publish';
  // The dialog goes with the state it asks about: it neither waits for that state to come back nor
  // keeps the fetches paused. A push that was refused because the branch is not there yet waits for
  // the read that says so.
  if (isPublishing && !isFirstPush && awaited?.state !== 'reading') {
    setPublishing(false);
  }

  const push = useBranchPush(specId);
  const pulls = usePulls(specId);
  /** Forgets how the last push and pulls ended, all of them or those whose error `matches`. */
  const forget = (matches?: (error: unknown) => boolean) => {
    for (const { isPending, isError, error, reset } of [push, pulls.branch, pulls.integration]) {
      if (!isPending && (matches === undefined || (isError && matches(error)))) {
        reset();
      }
    }
  };

  const remote = useFetchFromRemote(specId, state, {
    paused: isPaused || (isFirstPush && isPublishing),
    onFetched: (succeeded) => forget((error) => replacedByFetch(error, succeeded)),
  });
  if (state === undefined) {
    return undefined;
  }

  const { name } = state.remote;
  const seen = { branch: state.branch?.name ?? '', head: state.branch?.head ?? '' };
  const outgoing = state.branch?.outgoing;
  const isSeen = (request: typeof seen | undefined) =>
    request?.branch === seen.branch && request.head === seen.head;
  // An answer about another branch or commit says nothing about the branch now, unless it is that
  // the branch moved.
  const failedPush =
    row?.kind === 'to-push' && push.isError && (isSeen(push.variables) || isStale(push.error))
      ? pushNotice(push.error, name)
      : undefined;
  const failedPull =
    row?.kind === 'to-pull' && (isSeen(pulls.branch.variables) || isStale(pulls.branch.error))
      ? pulls.branch.isError
        ? pullErrorNotice(pulls.branch.error)
        : pulls.branch.data && pullNotice(pulls.branch.data.result)
      : undefined;
  const failure = failedPush?.unreachable
    ? undefined
    : (fetchFailure(state) ??
      (remote.unanswered
        ? fetchFailure({ remote: state.remote, fetch: { failure: { kind: 'other' } } })
        : undefined));

  const local = localIntegration(state);
  const send = (publish: boolean) => {
    setPublishing(false);
    const count = outgoing ? outgoing.code + outgoing.records : 0;
    push.mutate(
      { ...seen, ...(publish ? { publish: true } : {}) },
      {
        onSuccess: () => setSent({ head: seen.head, count, at: Date.now() }),
        onError: (error) => setPublishing(needsPublish(error)),
      },
    );
  };

  return {
    state,
    running:
      push.isPending || state.activity === 'pushing'
        ? 'push'
        : pulls.branch.isPending
          ? 'pull'
          : undefined,
    push: () => {
      forget();
      if (isFirstPush) {
        setPublishing(true);
      } else {
        send(false);
      }
    },
    pull: () => {
      forget();
      pulls.branch.mutate(seen);
    },
    pushNotice: failedPush,
    pullNotice: failedPull,
    sent: sent?.head === seen.head ? sent : undefined,
    fetch: {
      run: remote.allowed
        ? () => {
            forget();
            remote.fetch();
          }
        : undefined,
      isRunning: remote.fetching,
      isRefreshing: remote.refreshing,
      at: state.fetch?.at,
      failure: failure && { ...failure, isSignIn: state.fetch?.failure?.kind === 'auth' },
    },
    local: local && {
      branch: local.branch,
      behind: state.integration?.local?.behind ?? 0,
      hasOwn: (state.integration?.local?.ahead ?? 0) > 0,
      isPulling: pulls.integration.isPending,
      onPull:
        local.canPull && awaited?.holds !== true
          ? () => {
              forget();
              pulls.integration.mutate({ branch: local.branch });
            }
          : undefined,
      notice: !local.canPull
        ? undefined
        : pulls.integration.isError
          ? pullErrorNotice(pulls.integration.error)
          : pulls.integration.data &&
            pullNotice(pulls.integration.data.result, pulls.integration.data.branch),
    },
    firstPush: {
      isOpen: isPublishing && isFirstPush,
      onCancel: () => setPublishing(false),
      onConfirm: () => send(true),
    },
  };
}
