import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Button,
  InlineNote,
} from '@nevo/ui';
import type { SecuredWork } from '@nevo/specflow-contracts/workflow';
import { TextAction } from '../../../../shared/actions';
import { WorkflowRefusalAlert } from '../WorkflowRefusalAlert';
import { useSecuredWork } from './securedWork';

/**
 * In a Task's cancel confirmation (ADR 0037, O1): cancelling keeps the Task's set-aside work, which
 * then blocks the Specification's Close until it is restored or dropped. Drop set-aside work… is
 * the explicit way to delete it, a destructive confirmation that lists what it drops. Nothing while
 * the Task has none.
 */
export function CancelKeepsSetAside({
  specId,
  taskId,
}: {
  readonly specId: string;
  readonly taskId: string;
}) {
  const { t } = useTranslation();
  const { list, drop } = useSecuredWork({ specId, taskId });
  // The items the open confirmation names, captured when it opens: a refresh of the list while
  // the dialog is open must not change what the owner confirmed to drop.
  const [confirmed, setConfirmed] = useState<readonly SecuredWork[]>();
  const [dropFailed, setDropFailed] = useState<unknown>();
  const [dropping, setDropping] = useState(false);
  const items = (list.data?.items ?? []).filter((item) => item.disposition === 'set-aside');
  // While the confirmation is open, the note names the same captured items as the dialog.
  const shown = confirmed ?? items;
  if (shown.length === 0) {
    return null;
  }

  const label = (item: SecuredWork) =>
    t('workflowExecution.work.cancelKeepsItem', {
      step: item.stepTitle,
      attempt: item.attempt,
      count: item.count,
    });
  const dropAll = async () => {
    setDropping(true);
    setDropFailed(undefined);
    try {
      // One Drop per confirmed attempt, as the list offers it; the first refusal stops and is shown.
      for (const item of confirmed ?? []) {
        await drop.mutateAsync(item.attemptId);
      }

      setConfirmed(undefined);
    } catch (error) {
      setDropFailed(error);
    } finally {
      setDropping(false);
    }
  };

  return (
    <InlineNote tone="attention" icon="archive" data-cancel-keeps-set-aside={shown.length}>
      <span className="grid gap-1">
        <span>
          {t('workflowExecution.work.cancelKeeps', {
            count: shown.length,
            list: shown.map(label).join(', '),
          })}
        </span>
        <span>
          <TextAction
            onClick={() => {
              setDropFailed(undefined);
              setConfirmed(items);
            }}
          >
            {t('workflowExecution.work.dropSetAsideAction')}
          </TextAction>
        </span>
      </span>
      <AlertDialog
        open={confirmed !== undefined}
        onOpenChange={(open) => !dropping && !open && setConfirmed(undefined)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {t('workflowExecution.work.dropSetAsideDialog.title', { id: taskId })}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {t('workflowExecution.work.dropSetAsideDialog.body', {
                count: confirmed?.length ?? 0,
              })}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <ul className="grid list-disc gap-0.5 pl-5 text-body-sm text-content-secondary">
            {(confirmed ?? []).map((item) => (
              <li key={item.attemptId}>{label(item)}</li>
            ))}
          </ul>
          {dropFailed !== undefined ? <WorkflowRefusalAlert error={dropFailed} /> : null}
          <AlertDialogFooter>
            <AlertDialogCancel asChild>
              <Button variant="secondary" disabled={dropping}>
                {t('common.cancel')}
              </Button>
            </AlertDialogCancel>
            <Button
              variant="destructive"
              disabled={dropping}
              aria-busy={dropping}
              onClick={() => void dropAll()}
            >
              {t('workflowExecution.work.dropSetAsideDialog.confirm')}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </InlineNote>
  );
}
