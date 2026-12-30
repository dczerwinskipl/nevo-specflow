import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { BlockerLines } from './BlockerLines';
import {
  AbortConsequences,
  BranchUpdatePreviewDialog,
  ConfirmDialog,
  StartPointDialog,
} from './BranchUpdateDialogs';
import { ResolveWithAgentDialog } from './ResolveWithAgentDialog';
import { UpdateProgress } from './UpdateProgress';
import type { BranchUpdate } from './useBranchUpdate';

/** The dialogs of a branch update: what it brings, who solves its conflicts, what Abort discards. */
export function UpdateDialogs({
  update: { dialogs, stage, target, actions },
  willConflict,
  fetching,
  fetchNotice,
  onCloseAutoFocus,
}: {
  readonly update: BranchUpdate;
  /** In how many files the update would stop, once Git found it out. */
  readonly willConflict?: number | undefined;
  /** The fetch before the update, while it runs ("Fetching from origin…"): the update waits. */
  readonly fetching?: string | undefined;
  /** Why that fetch failed, said above what a dialog asks. */
  readonly fetchNotice?: ReactNode;
  readonly onCloseAutoFocus: (event: Event) => void;
}) {
  const { t } = useTranslation();
  const { dialog, preview, discarded } = dialogs;
  const refreshing = fetching ?? (dialogs.isReading ? t('git.branchUpdate.checking') : undefined);
  const startPoint = preview?.startPoint?.status === 'available' ? preview.startPoint : undefined;
  const asked = {
    pending: dialogs.isUpdating,
    progress: <UpdateProgress stage={stage} integration={target} />,
    outdated: dialogs.outdated,
    refreshing,
    notice: fetchNotice,
    blockers: preview ? (
      <BlockerLines
        held={preview}
        actions={actions}
        // Under what could not be read again: the reasons are lines of that status.
        plain={fetchNotice !== undefined && refreshing === undefined}
      />
    ) : null,
    onCancel: dialogs.onClose,
    onRefresh: dialogs.onRefresh,
    onCloseAutoFocus,
  };

  return (
    <>
      {preview ? (
        <BranchUpdatePreviewDialog
          {...asked}
          open={dialog === 'preview'}
          preview={preview}
          willConflict={willConflict}
          onConfirm={(takenBack) => dialogs.onUpdate(takenBack ? { takenBack } : {})}
        />
      ) : null}
      {preview && startPoint ? (
        <StartPointDialog
          {...asked}
          open={dialog === 'start-point'}
          preview={preview}
          startPoint={startPoint}
          onConfirm={(consent) => dialogs.onUpdate({ consent })}
        />
      ) : null}
      {preview ? null : (
        <ResolveWithAgentDialog
          open={dialog === 'resolve'}
          specId={dialogs.specId}
          count={dialogs.conflicts}
          sessions={dialogs.sessions}
          current={dialogs.resolverSession}
          pending={dialogs.isStartingAgent}
          refusal={dialogs.resolveRefusal}
          onCancel={dialogs.onClose}
          onStart={dialogs.onStartAgent}
          onCloseAutoFocus={onCloseAutoFocus}
        />
      )}
      <ConfirmDialog
        open={dialog === 'abort'}
        title={t('git.branchUpdate.abortTitle')}
        body={
          <AbortConsequences
            target={target}
            resolved={discarded.resolved}
            outside={discarded.outside}
          />
        }
        confirm={t('git.branchUpdate.abortConfirm')}
        pending={dialogs.isAborting}
        ready={discarded.isKnown}
        onCancel={dialogs.onClose}
        onConfirm={dialogs.onAbort}
        onCloseAutoFocus={onCloseAutoFocus}
      />
      <ConfirmDialog
        open={dialog === 'stop-and-abort'}
        title={t('git.branchUpdate.stopAndAbortTitle')}
        body={
          <AbortConsequences
            target={target}
            resolved={discarded.resolved}
            outside={discarded.outside}
            stopsAgent
          />
        }
        confirm={t('git.branchUpdate.stopAndAbortConfirm')}
        pending={dialogs.isAborting}
        onCancel={dialogs.onClose}
        onConfirm={dialogs.onStopAndAbort}
        onCloseAutoFocus={onCloseAutoFocus}
      />
    </>
  );
}
