import { useEffect, useId, useRef, useState } from 'react';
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
 * `onBusyChange` tells the cancel dialog while the confirmation is open or a drop runs: it then
 * neither cancels the Task nor closes, so a drop is never sent beside the cancel or cut off.
 */
export function CancelKeepsSetAside({
  specId,
  taskId,
  onBusyChange,
}: {
  readonly specId: string;
  readonly taskId: string;
  readonly onBusyChange?: (busy: boolean) => void;
}) {
  const { t } = useTranslation();
  const { list, drop } = useSecuredWork({ specId, taskId });
  // The items the open confirmation names, captured when it opens: a refresh of the list while
  // the dialog is open must not change what the owner confirmed to drop.
  const [confirmed, setConfirmed] = useState<readonly SecuredWork[]>();
  const [dropFailed, setDropFailed] = useState<unknown>();
  const [dropping, setDropping] = useState(false);
  const labelId = useId();
  const backRef = useRef<HTMLButtonElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  // Where focus goes once the note or its confirmation renders: none on the first render.
  const focusTo = useRef<'back' | 'trigger' | undefined>(undefined);
  const busy = confirmed !== undefined || dropping;
  useEffect(() => {
    onBusyChange?.(busy);
  }, [busy, onBusyChange]);
  useEffect(() => () => onBusyChange?.(false), [onBusyChange]);
  useEffect(() => {
    const target = focusTo.current === 'back' ? backRef : triggerRef;
    if (focusTo.current !== undefined) {
      target.current?.focus();
      focusTo.current = undefined;
    }
  }, [confirmed]);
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
      <div
        className="grid gap-2"
        role="group"
        aria-labelledby={labelId}
        data-cancel-drop-set-aside={confirmed.length}
      >
        <InlineNote tone="attention" icon="trash">
          <span id={labelId} className="font-medium text-content-primary">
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
              ref={backRef}
              size="sm"
              variant="secondary"
              disabled={dropping}
              onClick={() => {
                focusTo.current = 'trigger';
                setConfirmed(undefined);
              }}
            >
              {t('workflowExecution.work.dropSetAsideConfirm.back')}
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
            ref={triggerRef}
            onClick={() => {
              focusTo.current = 'back';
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
