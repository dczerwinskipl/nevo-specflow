import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { AccentBlock, Button, Icon, Typography } from '@nevo/ui';
import { useRuntimeMode } from '../../../../../app/useRuntimeMode';
import { productIcons } from '../../../../../shared/product-icons';
import { CloseSpecificationDialog } from '../CloseSpecificationDialog';
import { asksAboutFiles, CleanupActions, cleanupReason, ContinueRefused } from './CleanupPending';
import { useContinueClose, usePendingClose } from './usePendingClose';

/** Now's band with the attention bar: one line, why under it, and the actions at its end. */
function Band({
  icon,
  title,
  detail,
  note,
  actions,
}: {
  readonly icon: ReactNode;
  readonly title: string;
  readonly detail?: string;
  readonly note?: ReactNode;
  readonly actions: ReactNode;
}) {
  return (
    <AccentBlock bleed="narrow" className="border-status-attention" data-close-pending="">
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
        <div className="flex min-w-0 flex-1 basis-72 items-start gap-2.5" role="status">
          <span className="flex h-[1lh] shrink-0 items-center text-label-md text-status-attention">
            {icon}
          </span>
          <div className="grid min-w-0 gap-0.5">
            <Typography as="h2" variant="label-md">
              {title}
            </Typography>
            {detail ? (
              <Typography as="p" variant="body-sm" className="text-content-secondary">
                {detail}
              </Typography>
            ) : null}
            {note}
          </div>
        </div>
        <div className="flex flex-wrap gap-2 @max-[40rem]/app-content:w-full @max-[40rem]/app-content:flex-row-reverse @max-[40rem]/app-content:justify-end">
          {actions}
        </div>
      </div>
    </AccentBlock>
  );
}

interface Subject {
  readonly specId: string;
  readonly specTitle: string;
  readonly specKey?: string;
  /** The branch it is merged into, for the texts that name it. */
  readonly integrationBranch?: string;
  /** Opens its Repository, where the branch is updated. */
  readonly onOpenRepository?: () => void;
}

/**
 * On the Overview of an archived Specification whose Close is not finished: the worktree is still on
 * disk, the branch is not merged, or the Close stopped on its way. Try again removes the worktree;
 * Choose files opens the dialog that asks about them. Nothing without such a Close or without a repository (the demo), and nothing for a
 * person who cannot close.
 */
export function PendingCloseNotice(subject: Subject) {
  return useRuntimeMode() === 'project' ? <UnfinishedClose {...subject} /> : null;
}

function UnfinishedClose({
  specId,
  specTitle,
  specKey,
  integrationBranch,
  onOpenRepository,
}: Subject) {
  const { t } = useTranslation();
  const pending = usePendingClose(specId).data?.operation;
  const continued = useContinueClose(specId);
  const [merging, setMerging] = useState(false);
  const asked = asksAboutFiles(continued.operation?.cleanup) ? continued.operation : undefined;
  const subject = {
    specId,
    specTitle,
    ...(specKey !== undefined ? { specKey } : {}),
    ...(integrationBranch !== undefined ? { integrationBranch } : {}),
    ...(onOpenRepository ? { onOpenRepository } : {}),
  };

  if (pending?.status === 'cleanup-pending' && pending.cleanup) {
    const { reason, worktree, files } = pending.cleanup;
    // The files are decided in the dialog; without a decision, Try again asks again.
    const cleanup = asked
      ? { reason, worktree }
      : { reason, worktree, ...(files ? { files } : {}) };

    return (
      <>
        <Band
          icon={<Icon name="folder" size="sm" aria-hidden="true" />}
          title={t('workflowExecution.close.pending.noticeTitle')}
          detail={cleanupReason(t, cleanup, continued)}
          note={<ContinueRefused continued={continued} />}
          actions={<CleanupActions operation={pending} cleanup={cleanup} continued={continued} />}
        />
        <CloseSpecificationDialog
          {...subject}
          open={asked !== undefined}
          onOpenChange={(open) => !open && continued.reset()}
          {...(asked ? { unfinished: asked } : {})}
        />
      </>
    );
  }

  if (!pending || pending.status === 'completed') {
    return null;
  }

  if ('reason' in pending && pending.reason === 'archived-not-merged') {
    return (
      <>
        <Band
          icon={<productIcons.repository aria-hidden="true" className="size-4" />}
          title={t('workflowExecution.close.notMerged.title')}
          actions={
            <Button onClick={() => setMerging(true)}>
              {t('workflowExecution.close.merge.action')}
            </Button>
          }
        />
        <CloseSpecificationDialog
          {...subject}
          kind="worktree-close"
          open={merging}
          onOpenChange={setMerging}
        />
      </>
    );
  }

  // Stopped on its way: it holds the branch and the worktree until it is finished.
  return (
    <Band
      icon={<Icon name="circle-alert" size="sm" aria-hidden="true" />}
      title={t('workflowExecution.close.unfinished.title')}
      note={<ContinueRefused continued={continued} />}
      actions={
        <Button
          disabled={continued.isPending}
          aria-busy={continued.isPending || undefined}
          onClick={() => continued.send(pending)}
        >
          {t('workflowExecution.close.unfinished.finish')}
        </Button>
      }
    />
  );
}
