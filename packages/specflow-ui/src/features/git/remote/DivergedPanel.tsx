import { useRef, useState, type ReactNode } from 'react';
import { AccentBlock, Button, InlineNote, Typography } from '@nevo/ui';
import { useQueryClient } from '@tanstack/react-query';
import { GitFork } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { TextAction } from '../../../shared/actions';
import { newId } from '../../../shared/ids/newId';
import {
  branchUpdateKeys,
  readCheckoutAgain,
  useAwaitedRead,
  useCheckoutGitState,
} from '../read-model';
import { branchUpdateRefusal, branchUpdateRefusalText } from '../branch-update/api';
import { BlockerLines } from '../branch-update/BlockerLines';
import { BranchUpdatePreviewDialog } from '../branch-update/BranchUpdateDialogs';
import { branchComparisons } from '../branch-update/BranchUpdatePanel';
import type { OpenBranchCommitChanges } from '../branch-update/CommitHistory';
import {
  useBranchUpdateCommands,
  useBranchUpdateProgress,
  useUpstreamStatus,
} from '../branch-update/queries';
import { sourceName } from '../branch-update/source';
import type { BranchStatusActions } from '../branch-update/statusView';
import { UpdateProgress } from '../branch-update/UpdateProgress';
import { GitNotice } from './GitNotice';
import type { RemoteState } from './remoteView';

export type DivergedPanelActions = Pick<
  BranchStatusActions,
  'onOpenSession' | 'onViewChanges' | 'onOpenDocuments'
> & { readonly onOpenComparison?: OpenBranchCommitChanges | undefined };

/**
 * Both the branch and its counterpart on the remote have commits of their own: neither a push nor a
 * pull can go on. Pull and merge is the branch update with the remote's branch as its source, so a
 * conflict continues in Branch status like any other.
 */
export function DivergedPanel({
  specId,
  state,
  refreshing,
  fetchNotice,
  actions,
  open,
  onReview,
  onOpenChange,
}: {
  readonly specId: string;
  readonly state: RemoteState;
  /** The fetch before the merge, while it runs. */
  readonly refreshing?: string | undefined;
  /** Why that fetch failed. */
  readonly fetchNotice?: ReactNode;
  readonly actions: DivergedPanelActions;
  /** The confirmation is open. The screen's own state: a merge that is done removes this panel. */
  readonly open: boolean;
  readonly onReview: () => void;
  readonly onOpenChange: (open: boolean) => void;
}) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const upstream = useUpstreamStatus(specId, true);
  // Read before the screen's last operation ended: a merge waits for the next read.
  const awaited = useAwaitedRead(specId, branchUpdateKeys.upstream(specId));
  const gitOperation = useCheckoutGitState(specId).state?.operation;
  const { update } = useBranchUpdateCommands(specId);
  const [stale, setStale] = useState(false);
  const [failure, setFailure] = useState<string | undefined>(undefined);
  // One id per merge the owner confirms: a retry of the same confirmation replays it.
  const updateId = useRef('');
  const stage = useBranchUpdateProgress(specId, updateId.current, update.isPending);

  const status = upstream.data?.kind === 'preview' ? upstream.data : undefined;
  const preview = status?.preview;
  const source = preview?.integration ? sourceName(preview.integration) : '';
  const remote = state.remote.name;
  const { incoming, ahead } = state.branch!;
  const blockers = preview?.blockers ?? [];
  // Another Specification's records on the remote's side have no merge here: one line of our own.
  const records = blockers.some(({ kind }) => kind === 'spec-records-changed');
  const others = blockers.filter(({ kind }) => kind !== 'spec-records-changed');
  const held = !preview || others.length > 0 || awaited?.holds === true;
  const outdated = stale ? 'changed' : awaited?.state === 'failed' ? 'unread' : undefined;
  const readAgain =
    refreshing ?? (awaited && !outdated ? t('git.branchUpdate.checking') : undefined);
  const showChanges =
    status?.canCompare && actions.onOpenComparison
      ? branchComparisons(status.preview, actions.onOpenComparison)?.onViewIncomingChanges
      : undefined;

  const merge = () => {
    if (!preview) {
      return;
    }

    update.mutate(
      {
        operationId: updateId.current,
        base: 'git',
        from: 'upstream',
        previewFingerprint: preview.fingerprint,
        ...(preview.consequences.some((consequence) => consequence.requiresConfirmation)
          ? { confirmConsequences: true }
          : {}),
      },
      {
        onSuccess: () => onOpenChange(false),
        onError: (error) => {
          const body = branchUpdateRefusal(error);
          if (body?.code === 'BRANCH_UPDATE_STALE') {
            setStale(true);

            return;
          }

          onOpenChange(false);
          setFailure(branchUpdateRefusalText(error, t) ?? t('git.branchUpdate.requestFailed'));
        },
      },
    );
  };

  /** Why the merge is held; under a status that stands above, lines without an icon. */
  const heldUnder = (status: boolean) => (
    <>
      {records ? (
        <InlineNote tone="attention" {...(status ? { icon: null } : {})}>
          {t('git.remote.recordsChanged', { ref: source })}
        </InlineNote>
      ) : null}
      {others.length > 0 ? (
        <BlockerLines
          held={{ blockers: others }}
          integration={source}
          actions={{ ...actions, gitOperation }}
          plain={status || records}
        />
      ) : null}
    </>
  );

  return (
    <AccentBlock
      bleed="narrow"
      className="border-status-attention"
      role="region"
      aria-label={t('git.remote.divergedTitle', { remote })}
      data-remote-diverged=""
    >
      <div className="flex min-w-0 items-start gap-3">
        <GitFork
          aria-hidden="true"
          className="mt-0.5 block size-icon-md shrink-0 text-status-attention"
        />
        <div className="grid min-w-0 flex-1 gap-3">
          <div className="grid gap-1">
            <Typography as="h2" variant="section-title" className="text-content-primary">
              {t('git.remote.divergedTitle', { remote })}
            </Typography>
            <p className="text-body-sm text-content-secondary">
              {t('git.remote.divergedCounts', {
                incoming: t('git.remote.onlyOnRemote', { count: incoming.total, remote }),
                outgoing: ahead,
              })}
            </p>
          </div>
          {heldUnder(true)}
          {failure ? <GitNotice tone="danger" text={failure} /> : null}
          {upstream.isError ? (
            <GitNotice tone="danger" text={t('git.branchUpdate.requestFailed')} />
          ) : null}
          <div className="flex flex-wrap items-center gap-x-5 gap-y-2 empty:hidden">
            {state.can.pull && !records ? (
              <Button
                variant={held ? 'secondary' : 'primary'}
                disabled={held}
                onClick={() => {
                  updateId.current = newId();
                  setStale(false);
                  setFailure(undefined);
                  onReview();
                  onOpenChange(true);
                }}
              >
                {t('git.remote.pullAndMerge')}
              </Button>
            ) : null}
            {showChanges ? (
              <TextAction chevron="navigate" className="text-body-sm" onClick={showChanges}>
                {t('git.remote.showChanges')}
              </TextAction>
            ) : null}
          </div>
        </div>
      </div>
      {preview ? (
        <BranchUpdatePreviewDialog
          open={open}
          title={t('git.remote.pullAndMergeTitle')}
          confirm={t('git.remote.pullAndMerge')}
          preview={preview}
          pending={update.isPending}
          progress={<UpdateProgress stage={stage} integration={source} />}
          outdated={outdated}
          refreshing={readAgain}
          notice={fetchNotice}
          blockers={heldUnder(fetchNotice !== undefined && readAgain === undefined)}
          onCancel={() => onOpenChange(false)}
          onConfirm={merge}
          onRefresh={() => {
            setStale(false);
            updateId.current = newId();
            // The read after the refusal is the one it asks for.
            if (awaited?.state !== 'reading') {
              void (awaited ? readCheckoutAgain(queryClient, specId) : upstream.refetch());
            }
          }}
        />
      ) : null}
    </AccentBlock>
  );
}
