import { Button, InlineNote } from '@nevo/ui';
import { useTranslation } from 'react-i18next';
import type { OpenConflictFile } from './ConflictFiles';
import { MergeInProgress } from './MergeInProgress';
import { Actions, ReadOnly } from './StatusParts';
import type { BranchUpdateView, CheckoutLinks, MergeActions } from './statusView';
import { UpdateProgress } from './UpdateProgress';

/** An update of the branch that is open: running, stopped on conflicts, or waiting for a check. */
export function OpenUpdate({
  view,
  integration,
  actions,
  isReadOnly,
  files,
}: {
  readonly view: Exclude<BranchUpdateView, { kind: 'refused' }>;
  readonly integration: string;
  readonly actions: MergeActions & CheckoutLinks;
  /** Without `spec.update-branch`: every action is replaced by why. */
  readonly isReadOnly: boolean;
  readonly files: OpenConflictFile;
}) {
  return (
    <ReadOnly.Provider value={isReadOnly}>
      <div className="grid min-w-0 gap-3" data-branch-status={view.kind}>
        {view.kind === 'working' ? (
          <UpdateProgress stage={view.stage} integration={integration} />
        ) : view.kind === 'merge' ? (
          <MergeInProgress merge={view} actions={actions} files={files} />
        ) : (
          <Recovery view={view} onCheckAgain={actions.onCheckAgain} />
        )}
      </div>
    </ReadOnly.Provider>
  );
}

function Recovery({
  view,
  onCheckAgain,
}: {
  readonly view: Extract<BranchUpdateView, { kind: 'recovery' }>;
  readonly onCheckAgain: () => void;
}) {
  const { t } = useTranslation();
  const checkAgain = (
    <Button onClick={onCheckAgain} disabled={view.checking}>
      {t('git.branchUpdate.checkAgain')}
    </Button>
  );
  if (view.observed) {
    const isConcluded = view.observed === 'concluded-outside';

    return (
      <>
        <InlineNote
          tone="info"
          title={t(
            isConcluded
              ? 'git.branchUpdate.concludedOutsideTitle'
              : 'git.branchUpdate.abortedOutsideTitle',
          )}
        >
          {t(
            isConcluded
              ? 'git.branchUpdate.concludedOutsideBody'
              : 'git.branchUpdate.abortedOutsideBody',
          )}
        </InlineNote>
        <Actions>{checkAgain}</Actions>
      </>
    );
  }

  return (
    <>
      <InlineNote tone="attention" title={t('git.branchUpdate.recoveryTitle')}>
        {t('git.branchUpdate.recoveryBody')}
      </InlineNote>
      {view.stillUnresolved && !view.checking ? (
        <p className="text-body-sm text-content-primary" role="status">
          {t('git.branchUpdate.recoveryStill')}
        </p>
      ) : null}
      <Actions reason={t('git.branchUpdate.recoveryAbortReason')}>
        {checkAgain}
        {/* Enabled only once Check again confirms the merge is this update's own (8.2). */}
        <Button variant="secondary" disabled>
          {t('git.branchUpdate.abort')}
        </Button>
      </Actions>
    </>
  );
}
