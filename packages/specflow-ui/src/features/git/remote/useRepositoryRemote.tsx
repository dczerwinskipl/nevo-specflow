import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { TextAction } from '../../../shared/actions';
import type { BranchUpdateRemote } from '../branch-update/BranchUpdatePanel';
import { useBranchUpdateStatus } from '../branch-update/queries';
import { ComparisonLine } from './ComparisonLine';
import { DivergedPanel, type DivergedPanelActions } from './DivergedPanel';
import { FirstPushDialog } from './FirstPushDialog';
import { GitNotice } from './GitNotice';
import { LocalIntegrationLine } from './LocalIntegrationLine';
import { needsPublish, pullErrorNotice, pullNotice, pushNotice } from './outcomes';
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
  const updateOpen = useBranchUpdateStatus(specId).data?.kind === 'operation';
  const [dialogOpen, setDialogOpen] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const { allowed, fetch, fetching, unanswered } = useFetchFromRemote(
    specId,
    state,
    dialogOpen || publishing,
  );
  const push = useBranchPush(specId);
  const pulls = usePulls(specId);
  if (state === undefined) {
    return undefined;
  }

  const { name, host } = state.remote;
  const head = state.branch?.head ?? '';
  const row = remoteRow(state);
  const local = localIntegration(state);
  // An answer about a commit the branch is no longer at says nothing about the branch now.
  const notice =
    row?.kind === 'to-push' && push.isError && push.variables.head === head
      ? pushNotice(push.error, name)
      : row?.kind === 'to-pull' && pulls.branch.variables?.head === head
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
      { head, ...(publish ? { publish: true } : {}) },
      { onError: (error) => setPublishing(needsPublish(error)) },
    );
  };

  const act = (action: NonNullable<RemoteRow['action']>) => {
    if (action === 'publish') {
      setPublishing(true);
    } else if (action === 'push') {
      send(false);
    } else {
      pulls.branch.mutate({ head });
    }
  };

  const fetchAction = allowed ? (
    <TextAction onClick={fetch}>{t('git.remote.fetch')}</TextAction>
  ) : undefined;
  const refreshing = fetching ? t('git.remote.fetching', { remote: name }) : undefined;
  const diverged = state.branch?.state === 'diverged' && !updateOpen;

  return {
    label: host === undefined ? name : `${name} · ${host}`,
    integrationBranch: state.integration?.branch,
    panel: diverged ? (
      <DivergedPanel
        specId={specId}
        state={state}
        refreshing={refreshing}
        actions={actions}
        onReview={fetch}
        onDialogChange={setDialogOpen}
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
              <RemoteSection
                row={row}
                running={push.isPending ? 'push' : pulls.branch.isPending ? 'pull' : undefined}
                notice={notice}
                onAction={act}
              />
              <FirstPushDialog
                open={publishing}
                state={state}
                onCancel={() => setPublishing(false)}
                onConfirm={() => send(true)}
              />
            </>
          ),
        }
      : undefined,
    branchUpdate: {
      diverged,
      refreshing,
      onReview: fetch,
      onDialogChange: setDialogOpen,
      comparison: (source) => (
        <ComparisonLine
          state={state}
          source={source}
          fetching={fetching}
          onFetch={allowed && !failure ? fetch : undefined}
        />
      ),
      notices:
        failure || local ? (
          <div className="grid gap-1.5 pt-1">
            {failure ? (
              <GitNotice tone="info" {...failure} action={fetching ? undefined : fetchAction} />
            ) : null}
            {local ? (
              <LocalIntegrationLine
                text={local.text}
                pulling={pulls.integration.isPending}
                onPull={local.canPull ? () => pulls.integration.mutate() : undefined}
              />
            ) : null}
            {localNotice ? <GitNotice {...localNotice} /> : null}
          </div>
        ) : undefined,
    },
  };
}
