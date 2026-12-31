import type { Message } from '../../../i18n/message';
import type { useFetchFromRemote } from './queries';
import { fetchFailure, localIntegration, type RemoteState } from './remoteView';

/** How fresh what is known of the remote is, and the fetch that makes it newer. */
export interface FetchView {
  /** Absent without the right to fetch. */
  readonly run?: (() => void) | undefined;
  readonly isRunning: boolean;
  /** The fetch the page makes on its own. */
  readonly isRefreshing: boolean;
  readonly at?: string | undefined;
  readonly failure?:
    | { readonly text: Message; readonly detail?: string | undefined; readonly isSignIn: boolean }
    | undefined;
}

export function fetchView(
  state: RemoteState,
  remote: ReturnType<typeof useFetchFromRemote>,
  {
    onRun,
    isSaid = false,
  }: {
    readonly onRun?: () => void;
    /** That the remote does not answer is said already, of a push. */
    readonly isSaid?: boolean;
  } = {},
): FetchView {
  const failure = isSaid
    ? undefined
    : (fetchFailure(state) ??
      (remote.unanswered
        ? fetchFailure({ remote: state.remote, fetch: { failure: { kind: 'other' } } })
        : undefined));

  return {
    run: remote.allowed
      ? () => {
          onRun?.();
          remote.fetch();
        }
      : undefined,
    isRunning: remote.fetching,
    isRefreshing: remote.refreshing,
    at: state.fetch?.at,
    failure: failure && { ...failure, isSignIn: state.fetch?.failure?.kind === 'auth' },
  };
}

/** The project's local integration branch against the remote's, where they differ. */
export function localView(state: RemoteState) {
  const local = localIntegration(state);

  return (
    local && {
      ...local,
      behind: state.integration?.local?.behind ?? 0,
      hasOwn: (state.integration?.local?.ahead ?? 0) > 0,
    }
  );
}
