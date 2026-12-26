import type { ReactNode } from 'react';
import type { TFunction } from 'i18next';
import { Trans, useTranslation } from 'react-i18next';
import { Button, InlineNote } from '@nevo/ui';
import type { CloseCleanup } from '@nevo/specflow-contracts/specs';
import type { CloseOperation } from '../../api';
import type { WorkflowRefusal } from '../../refusal';
import { closeRefusalKey } from '../closeDialogOutcome';
import { CopyAction } from '../CopyAction';
import { SessionLinks, type SpecificationSession } from './AgentWorking';
import { pendingStateOf, type PendingState } from './pendingState';
import type { ContinuedClose } from './usePendingClose';
import type { WorktreeChoice } from './useWorktreeChoice';

function titleOf(t: TFunction, state: PendingState): string {
  switch (state) {
    case 'not-merged':
      return t('workflowExecution.close.notMerged');
    case 'worktree-left':
      return t('workflowExecution.close.pending.worktreeLeft');
    case 'worktree-in-use':
      return t('workflowExecution.close.pending.inUse');
    case 'worktree-stays':
      return t('workflowExecution.close.pending.onDisk');
    case 'interrupted':
      return t('workflowExecution.close.unfinished.title');
  }
}

/** Why the worktree stays, or that another attempt changed nothing; else the title says it all. */
function detailOf(
  t: TFunction,
  operation: CloseOperation,
  continued: ContinuedClose,
): string | undefined {
  const keepOnly = operation.cleanup?.files?.keepOnly;

  switch (pendingStateOf(operation)) {
    case 'worktree-stays':
      return keepOnly === undefined
        ? t('workflowExecution.close.pending.changed')
        : t(`workflowExecution.close.pending.keepOnly.${keepOnly}`);
    case 'worktree-in-use':
      return continued.operation === undefined
        ? undefined
        : t('workflowExecution.close.pending.stillInUse');
    default:
      return undefined;
  }
}

const SHORT_COMMIT = 7;

export interface PendingStatus {
  readonly title: string;
  readonly detail?: ReactNode;
}

/**
 * The merge the Runtime cannot prove. With later commits on top of it, those are to be kept before the
 * branch moves back. When it is `done`, the folder of the target is changed or on another branch; one
 * that is `pending` is to be finished in Git.
 */
export function unprovenMerge(
  t: TFunction,
  { branch, commit, laterCommits }: NonNullable<WorkflowRefusal['unfinishedMerge']>,
  mergeState?: CloseOperation['mergeState'],
): PendingStatus {
  const key = laterCommits
    ? 'laterCommits'
    : mergeState === 'pending'
      ? 'unfinishedMerge'
      : mergeState === 'done'
        ? 'changedTarget'
        : 'unprovenMerge';

  return {
    title: t(`workflowExecution.close.pending.${key}.title`, { branch }),
    detail: (
      <>
        {t(`workflowExecution.close.pending.${key}.line`, {
          branch,
          commit: commit.slice(0, SHORT_COMMIT),
        })}{' '}
        {key === 'changedTarget' ? null : (
          <CopyAction text={commit} label={t('git.changes.copySha')} />
        )}
      </>
    ),
  };
}

/** What is left of a Close, or what refused to finish it, in the words of the dialog and Overview. */
export function pendingStatus(
  t: TFunction,
  operation: CloseOperation,
  continued: ContinuedClose,
  refusal: WorkflowRefusal | undefined = continued.refusal,
): PendingStatus {
  if (refusal?.unfinishedMerge) {
    return unprovenMerge(t, refusal.unfinishedMerge, operation.mergeState);
  }

  const detail = detailOf(t, operation, continued);

  return {
    title: titleOf(t, pendingStateOf(operation)),
    ...(detail === undefined ? {} : { detail }),
  };
}

/** The files are listed and the person can decide about them; else the removal is tried again. */
export const asksAboutFiles = (cleanup: CloseCleanup | undefined) =>
  cleanup?.files !== undefined &&
  cleanup.files.keepOnly === undefined &&
  cleanup.files.ask.count > 0;

const CODE = <code className="font-mono text-content-primary [overflow-wrap:anywhere]" />;

/** The command that shows how far the Close `operationId` got. */
export function InspectClose({ operationId }: { readonly operationId: string }) {
  const { t } = useTranslation();
  const command = `nevo-specflow specs close-inspect ${operationId}`;

  return (
    <span className="block text-body-sm">
      <Trans
        i18nKey="workflowExecution.close.inspect"
        values={{ command }}
        components={{ code: CODE }}
      />{' '}
      <CopyAction text={command} label={t('workflowExecution.close.failedCommits.copyCommand')} />
    </span>
  );
}

/** Why it was refused, where no status above names what it is about. */
function refusalText(t: TFunction, refusal: WorkflowRefusal): string {
  const text = t(closeRefusalKey(refusal));
  switch (refusal.documentCause) {
    case 'commit-uncommitted':
      return `${t('workflowExecution.close.heldBy.checkout')}. ${text}`;
    case 'commit-failed':
      return `${t('workflowExecution.close.documentCommitFailed')}. ${text}`;
    default:
      return text;
  }
}

/** The Sessions of the agent that keeps the Close from going on; none when it is something else. */
export const workingSessions = (refusal: WorkflowRefusal | undefined): readonly string[] =>
  refusal?.closeReason === 'agent-working'
    ? refusal.blockers.flatMap(({ subjectIds }) => subjectIds)
    : [];

/**
 * The request to continue was refused, or its answer was lost. A merge that is not proven is the
 * status itself ({@link pendingStatus}).
 */
export function ContinueRefused({
  refusal,
  operationId,
  sessions = [],
}: {
  readonly refusal: WorkflowRefusal | undefined;
  /** The Close that was continued. */
  readonly operationId: string;
  /** To name the Session of an agent that still works. */
  readonly sessions?: readonly SpecificationSession[] | undefined;
}) {
  const { t } = useTranslation();
  if (!refusal || refusal.unfinishedMerge) {
    return null;
  }

  return (
    <InlineNote tone="attention" role="status">
      <span className="[overflow-wrap:anywhere]">
        {refusal.outcomeUnknown
          ? t('workflowExecution.close.pending.noAnswer')
          : refusalText(t, refusal)}
        {refusal.code === 'CLOSE_RECOVERY_REQUIRED' && !refusal.outcomeUnknown ? (
          <InspectClose operationId={operationId} />
        ) : null}
        <SessionLinks ids={workingSessions(refusal)} sessions={sessions} />
      </span>
    </InlineNote>
  );
}

/**
 * Remove the worktree or Try removing again, and beside it Keep the worktree once the Close itself
 * is done; a worktree that stays has only the latter. Files nobody decided about are listed by the
 * same request. With files to decide about (`choice`), one action that says what was chosen.
 */
export function CleanupActions({
  operation,
  choice,
  continued,
}: {
  readonly operation: CloseOperation;
  /** Only where the files are listed. */
  readonly choice?: WorktreeChoice;
  readonly continued: ContinuedClose;
}) {
  const { t } = useTranslation();
  const busy = continued.isPending;

  if (choice && asksAboutFiles(operation.cleanup)) {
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

  const state = pendingStateOf(operation);
  const stays = state === 'worktree-stays';

  return (
    <>
      {operation.status === 'cleanup-pending' ? (
        <Button
          data-initial-focus=""
          variant={stays ? 'primary' : 'secondary'}
          disabled={busy}
          onClick={() => continued.send(operation, { worktree: 'keep' })}
        >
          {t('workflowExecution.close.files.keep')}
        </Button>
      ) : null}
      {stays ? null : (
        <Button
          disabled={busy}
          aria-busy={busy || undefined}
          onClick={() => continued.send(operation)}
        >
          {continued.refusal?.unfinishedMerge
            ? t('workflowExecution.close.tryAgain')
            : state === 'worktree-in-use'
              ? t('workflowExecution.close.pending.tryRemoving')
              : t('workflowExecution.close.pending.remove')}
        </Button>
      )}
    </>
  );
}
