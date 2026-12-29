import { useEffect, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { branchUpdateKeys, isReadAfter, useAwaitedRead } from '../read-model';
import { GitNotice } from './GitNotice';
import { LastFetchedNotice } from './LastFetchedNotice';
import { pullErrorNotice, pullNotice } from './outcomes';
import { useFetchFromRemote, usePulls, useRemoteRead } from './queries';
import { fetchFailure, localIntegration } from './remoteView';

/** A remote that does not answer holds what waits for the fetch no longer than this. */
const WAIT_MS = 10_000;

/** The pull of the project's local integration branch, offered where it is out of date. */
export interface IntegrationPull {
  readonly pending: boolean;
  /** Why the last pull moved nothing. */
  readonly notice?: ReactNode;
  /** Pulls; `onPulled` once nothing more is left to pull. */
  readonly send: (onPulled: () => void) => void;
}

export interface FreshIntegration {
  /** The integration branch may be read now: fetched, or there is nothing to wait for. */
  readonly ready: boolean;
  /** "Fetching from origin…", while that is what it waits for. */
  readonly fetching?: string | undefined;
  /** Why the facts are those of an earlier fetch, and how old they are. */
  readonly notice?: ReactNode;
  /** Absent: a pull does not help `branch`, or the reader may not. */
  readonly pullOf: (branch: string) => IntegrationPull | undefined;
  readonly forgetPull: () => void;
}

/**
 * For a dialog that reads the integration branch once: a fetch before that read (`enabled`), with
 * the throttle of the Repository screen. Offline or without an answer the read goes on with the last
 * fetched state. Without a remote it is ready at once.
 */
export function useFreshIntegration(
  specId: string,
  { enabled }: { readonly enabled: boolean },
): FreshIntegration {
  const { t } = useTranslation();
  const read = useRemoteRead(specId);
  const state = read.data?.remote ? read.data : undefined;
  // Once: a fetch when the window gets focus back would change what the person decides about.
  const [settled, setSettled] = useState<{ readonly late?: { readonly at?: string } }>();
  const { allowed, refreshing } = useFetchFromRemote(specId, state, {
    paused: !enabled || settled !== undefined,
    onFetched: () => undefined,
  });
  const pull = usePulls(specId).integration;
  // Until the remote is read again, this still offers the pull that was done.
  const isReading = isReadAfter(
    useAwaitedRead(specId, branchUpdateKeys.remote(specId)),
    'pull-integration',
  );
  const waits = enabled && settled === undefined && (read.isPending || refreshing);
  if (enabled && settled === undefined && !waits) {
    setSettled({});
  }

  const at = state?.fetch?.at;
  useEffect(() => {
    if (!waits) {
      return undefined;
    }

    const timer = window.setTimeout(
      () => setSettled({ late: at === undefined ? {} : { at } }),
      WAIT_MS,
    );

    return () => window.clearTimeout(timer);
  }, [waits, at]);

  const fetch = settled?.late
    ? { ...settled.late, failure: { kind: 'timeout' as const } }
    : state?.fetch;
  const failure =
    state && settled && allowed ? fetchFailure({ remote: state.remote, fetch }) : undefined;
  const local = state && localIntegration(state);
  const refused = pull.isError
    ? pullErrorNotice(pull.error)
    : pull.data && pullNotice(pull.data.result, pull.data.branch);

  return {
    ready: settled !== undefined,
    fetching: waits && state ? t('git.remote.fetching', { remote: state.remote.name }) : undefined,
    notice: failure ? (
      <LastFetchedNotice
        plain
        text={failure.text}
        // Without access, signing in is what helps: the age says nothing more.
        at={fetch?.failure?.kind === 'auth' ? undefined : fetch?.at}
      />
    ) : undefined,
    pullOf: (branch) =>
      local?.canPull && local.branch === branch
        ? {
            pending: pull.isPending || isReading,
            notice: refused ? (
              <GitNotice plain tone="info" text={refused.text} detail={refused.detail} />
            ) : undefined,
            send: (onPulled) =>
              pull.mutate(
                { branch },
                {
                  onSuccess: (pulled) => {
                    if (pullNotice(pulled.result, pulled.branch) === undefined) {
                      onPulled();
                    }
                  },
                },
              ),
          }
        : undefined,
    forgetPull: pull.reset,
  };
}
