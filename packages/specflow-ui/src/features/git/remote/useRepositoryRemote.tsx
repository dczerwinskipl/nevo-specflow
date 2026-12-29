import { useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { TextAction } from '../../../shared/actions';
import type { BranchUpdateRemote } from '../branch-update/BranchUpdatePanel';
import { useBranchUpdateStatus } from '../branch-update/queries';
import { branchUpdateKeys, useAwaitedRead } from '../read-model';
import { ComparisonLine } from './ComparisonLine';
import { DivergedPanel, type DivergedPanelActions } from './DivergedPanel';
import { FirstPushDialog } from './FirstPushDialog';
import { GitDetails, GitNotice } from './GitNotice';
import { LastFetchedNotice } from './LastFetchedNotice';
import { LocalIntegrationLine } from './LocalIntegrationLine';
import {
  isStale,
  needsPublish,
  pullErrorNotice,
  pullNotice,
  pushNotice,
  replacedByFetch,
} from './outcomes';
import { useBranchPush, useFetchFromRemote, usePulls, useRemoteState } from './queries';
import { RemoteSection } from './RemoteSection';
import { fetchFailure, localIntegration, remoteRow, type RemoteRow } from './remoteView';

/** What the Git remote adds to the Repository screen, in the screen's own places. */
export interface RepositoryRemote {
  /** The Remote fact: `origin · github.com`. */
  readonly label: string;
  /** Above the screen's sections: the branch and the remote have diverged. */
  readonly panel?: ReactNode;
  /** The side column's section: what to push or to pull, or that nothing waits (no title). */
  readonly section?: { readonly title?: string | undefined; readonly body: ReactNode } | undefined;
  /** For Branch status. */
  readonly branchUpdate: BranchUpdateRemote;
  /** The remote's integration branch, when it has one. */
  readonly integrationBranch?: string | undefined;
}

/**
 * The Git remote on the Repository screen (ADR 0044): fetched when the screen opens and on focus,
 * compared, pushed and pulled. `undefined` without a remote, or where the Runtime reads none: the
 * screen is then as it was.
 */
export function useRepositoryRemote(
  specId: string,
  actions: DivergedPanelActions,
): RepositoryRemote | undefined {
  const { t } = useTranslation();
  const state = useRemoteState(specId);
  const awaited = useAwaitedRead(specId, branchUpdateKeys.remote(specId));
  const updateOpen = useBranchUpdateStatus(specId).data?.kind === 'operation';
  const [updateDialog, setUpdateDialog] = useState(false);
  const [mergeDialog, setMergeDialog] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const pushRegion = useRef<HTMLDivElement>(null);
  const row = state && remoteRow(state);
  // Merged here just now: the two are one, or its conflict comes with the next read.
  const isMerged = awaited?.state === 'reading' && awaited.after === 'pull-and-merge';
  const diverged = state?.branch?.state === 'diverged' && !updateOpen && !isMerged;
  const publishes = row?.action === 'publish';
  // A dialog goes with the state it asks about: it neither waits for that state to come back nor
  // keeps the fetches paused.
  if (mergeDialog && !diverged) {
    setMergeDialog(false);
  }

  // A push that was refused because the branch is not there yet waits for the read that says so.
  if (publishing && !publishes && awaited?.state !== 'reading') {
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
    paused: updateDialog || (diverged && mergeDialog) || (publishes && publishing),
    onFetched: (succeeded) => forget((error) => replacedByFetch(error, succeeded)),
  });
  if (state === undefined) {
    return undefined;
  }

  const { allowed, fetching, unanswered } = remote;
  const fetch = () => {
    forget();
    remote.fetch();
  };

  const { name, host } = state.remote;
  const seen = { branch: state.branch?.name ?? '', head: state.branch?.head ?? '' };
  const isSeen = (request: typeof seen | undefined) =>
    request?.branch === seen.branch && request.head === seen.head;
  const local = localIntegration(state);
  // An answer about another branch or commit says nothing about the branch now, unless it is that
  // the branch moved.
  const notice =
    row?.kind === 'to-push' && push.isError && (isSeen(push.variables) || isStale(push.error))
      ? pushNotice(push.error, name)
      : row?.kind === 'to-pull' && (isSeen(pulls.branch.variables) || isStale(pulls.branch.error))
        ? pulls.branch.isError
          ? pullErrorNotice(pulls.branch.error)
          : pulls.branch.data && pullNotice(pulls.branch.data.result)
        : undefined;
  const localNotice = !local?.canPull
    ? undefined
    : pulls.integration.isError
      ? pullErrorNotice(pulls.integration.error)
      : pulls.integration.data &&
        pullNotice(pulls.integration.data.result, pulls.integration.data.branch);
  const failure = notice?.unreachable
    ? undefined
    : (fetchFailure(state) ??
      (unanswered
        ? fetchFailure({ remote: state.remote, fetch: { failure: { kind: 'other' } } })
        : undefined));

  const send = (publish: boolean) => {
    setPublishing(false);
    push.mutate(
      { ...seen, ...(publish ? { publish: true } : {}) },
      { onError: (error) => setPublishing(needsPublish(error)) },
    );
  };

  const act = (action: NonNullable<RemoteRow['action']>) => {
    forget();
    if (action === 'publish') {
      setPublishing(true);
    } else if (action === 'push') {
      send(false);
    } else {
      pulls.branch.mutate(seen);
    }
  };

  const fetchAction = allowed ? (
    <TextAction onClick={fetch}>{t('git.remote.fetch')}</TextAction>
  ) : undefined;
  const refreshing = fetching ? t('git.remote.fetching', { remote: name }) : undefined;
  const fetchNotice = failure ? (
    <LastFetchedNotice
      text={failure.text}
      // Without access, signing in is what helps: the age says nothing more.
      at={state.fetch?.failure?.kind === 'auth' ? undefined : state.fetch?.at}
    />
  ) : undefined;

  return {
    label: host === undefined ? name : `${name} · ${host}`,
    integrationBranch: state.integration?.branch,
    panel: diverged ? (
      <DivergedPanel
        specId={specId}
        state={state}
        refreshing={refreshing}
        fetchNotice={fetchNotice}
        actions={actions}
        open={mergeDialog}
        onReview={fetch}
        onOpenChange={setMergeDialog}
      />
    ) : undefined,
    section: row
      ? {
          title:
            row.kind === 'to-push'
              ? t('git.remote.toPush')
              : row.kind === 'to-pull'
                ? t('git.remote.toPull')
                : undefined,
          body: (
            <>
              <div ref={pushRegion} tabIndex={-1} className="min-w-0 outline-none">
                <RemoteSection
                  row={row}
                  running={push.isPending ? 'push' : pulls.branch.isPending ? 'pull' : undefined}
                  awaited={awaited}
                  notice={notice}
                  onAction={act}
                />
              </div>
              <FirstPushDialog
                open={publishing && publishes}
                state={state}
                onCancel={() => setPublishing(false)}
                onConfirm={() => send(true)}
                onCloseAutoFocus={(event) => {
                  event.preventDefault();
                  // Push, or the place it stood in: it is gone while the push runs and after it.
                  (pushRegion.current?.querySelector('button') ?? pushRegion.current)?.focus();
                }}
              />
            </>
          ),
        }
      : undefined,
    branchUpdate: {
      diverged,
      refreshing,
      fetchingOnOpen: remote.refreshing,
      fetchNotice,
      onReview: fetch,
      onDialogChange: setUpdateDialog,
      comparison: (source) => (
        <ComparisonLine
          state={state}
          source={source}
          busy={
            fetching
              ? 'fetching'
              : awaited?.state === 'reading' && awaited.after === 'fetch'
                ? 'reading'
                : undefined
          }
          onFetch={allowed && !failure ? fetch : undefined}
        />
      ),
      notices:
        failure || local ? (
          <div className="grid gap-2">
            {local ? (
              <LocalIntegrationLine
                text={local.text}
                pulling={pulls.integration.isPending}
                awaited={awaited}
                onPull={
                  local.canPull
                    ? () => {
                        forget();
                        pulls.integration.mutate({ branch: local.branch });
                      }
                    : undefined
                }
              />
            ) : null}
            {localNotice ? <GitNotice {...localNotice} /> : null}
            {failure ? (
              <GitNotice
                tone="info"
                text={failure.text}
                action={fetching ? undefined : fetchAction}
              />
            ) : null}
          </div>
        ) : undefined,
      noticeDetails: failure?.detail ? <GitDetails>{failure.detail}</GitDetails> : undefined,
    },
  };
}
