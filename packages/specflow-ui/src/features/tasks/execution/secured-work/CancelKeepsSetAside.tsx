import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, InlineNote } from '@nevo/ui';
import type { SecuredWork } from '@nevo/specflow-contracts/workflow';
import { TextAction } from '../../../../shared/actions';
import { WorkflowRefusalAlert } from '../WorkflowRefusalAlert';
import { useSecuredWork } from './securedWork';

/**
 * In a Task's cancel confirmation (ADR 0037, O1): cancelling keeps the Task's stashed (set-aside)
 * work, which then blocks the Specification's Close until it is restored or dropped. Drop stashed
 * changes… is the explicit way to delete it: a destructive confirmation in place of the note (never
 * a dialog over the cancel dialog) that lists what it drops. Nothing while the Task has none.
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

  if (confirmed !== undefined) {
    return (
      <div className="grid gap-2" data-cancel-drop-set-aside={confirmed.length}>
        <InlineNote tone="attention" icon="trash">
          <span className="font-medium text-content-primary">
            {t('workflowExecution.work.dropSetAsideConfirm.body')}
          </span>
        </InlineNote>
        <div className="grid gap-2 pl-6 text-body-sm text-content-secondary">
          <ul className="grid list-disc gap-0.5 pl-5">
            {confirmed.map((item) => (
              <li key={item.attemptId}>{label(item)}</li>
            ))}
          </ul>
          {dropFailed !== undefined ? <WorkflowRefusalAlert error={dropFailed} /> : null}
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              variant="secondary"
              disabled={dropping}
              onClick={() => setConfirmed(undefined)}
            >
              {t('workflowExecution.work.dropSetAsideConfirm.keep')}
            </Button>
            <Button
              size="sm"
              variant="destructive"
              disabled={dropping}
              aria-busy={dropping}
              onClick={() => void dropAll()}
            >
              {t('workflowExecution.work.dropSetAsideConfirm.confirm')}
            </Button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <InlineNote tone="attention" icon="archive" data-cancel-keeps-set-aside={shown.length}>
      <span className="grid gap-1">
        <span>
          {t('workflowExecution.work.cancelKeeps', { list: shown.map(label).join(', ') })}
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
    </InlineNote>
  );
}
