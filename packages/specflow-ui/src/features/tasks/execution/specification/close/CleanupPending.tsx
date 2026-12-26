import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { Button, InlineNote } from '@nevo/ui';
import type { CloseCleanup } from '@nevo/specflow-contracts/specs';
import type { CloseOperation } from '../../api';
import { closeRefusalKey } from '../closeDialogOutcome';
import type { ContinuedClose } from './usePendingClose';
import type { WorktreeChoice } from './useWorktreeChoice';

/** Why the worktree is still on disk; after an attempt that changed nothing, that it did not. */
export function cleanupReason(t: TFunction, cleanup: CloseCleanup, continued: ContinuedClose) {
  if (cleanup.files?.keepOnly !== undefined) {
    return t(`workflowExecution.close.pending.keepOnly.${cleanup.files.keepOnly}`);
  }

  return continued.operation !== undefined && cleanup.reason === 'files-in-use'
    ? t('workflowExecution.close.pending.stillInUse')
    : t(`workflowExecution.close.pending.reason.${cleanup.reason}`);
}

/** The files are listed and the person can decide about them; else the removal is tried again. */
export const asksAboutFiles = (cleanup: CloseCleanup | undefined) =>
  cleanup?.files !== undefined &&
  cleanup.files.keepOnly === undefined &&
  cleanup.files.ask.count > 0;

/** The request to continue was refused, or its answer was lost: it can be sent again. */
export function ContinueRefused({ continued }: { readonly continued: ContinuedClose }) {
  const { t } = useTranslation();
  if (!continued.refusal) {
    return null;
  }

  return (
    <InlineNote tone="attention" role="status">
      {continued.refusal.outcomeUnknown
        ? t('workflowExecution.close.pending.noAnswer')
        : t(closeRefusalKey(continued.refusal))}
    </InlineNote>
  );
}

/**
 * Keep the worktree and Try again; a worktree that changed after the merge, or that can only be
 * kept, has no Try again. Files nobody decided about are listed by the same request, so it then says
 * Choose files. With files to decide about, one action that says what was chosen.
 */
export function CleanupActions({
  operation,
  cleanup,
  choice,
  continued,
}: {
  readonly operation: CloseOperation;
  readonly cleanup: CloseCleanup;
  /** Only where the files are listed. */
  readonly choice?: WorktreeChoice;
  readonly continued: ContinuedClose;
}) {
  const { t } = useTranslation();
  const busy = continued.isPending;

  if (choice && asksAboutFiles(cleanup)) {
    return (
      <Button
        disabled={busy}
        aria-busy={busy || undefined}
        onClick={() => continued.send(operation, choice.request)}
      >
        {choice.keeps
          ? t('workflowExecution.close.files.keep')
          : t('workflowExecution.close.pending.remove')}
      </Button>
    );
  }

  const keepOnly = cleanup.reason === 'worktree-changed' || cleanup.files?.keepOnly !== undefined;

  return (
    <>
      <Button
        data-initial-focus=""
        variant={keepOnly ? 'primary' : 'secondary'}
        disabled={busy}
        onClick={() => continued.send(operation, { worktree: 'keep' })}
      >
        {t('workflowExecution.close.files.keep')}
      </Button>
      {keepOnly ? null : (
        <Button
          disabled={busy}
          aria-busy={busy || undefined}
          onClick={() => continued.send(operation)}
        >
          {cleanup.reason === 'files-need-decision'
            ? t('workflowExecution.close.pending.chooseFiles')
            : t('workflowExecution.close.pending.tryAgain')}
        </Button>
      )}
    </>
  );
}
