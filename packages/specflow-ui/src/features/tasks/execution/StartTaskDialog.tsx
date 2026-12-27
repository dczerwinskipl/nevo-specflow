import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Button,
  DescriptionList,
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogDismiss,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  InlineNote,
} from '@nevo/ui';
import type { WorkflowActionProjection } from '@nevo/specflow-contracts/workflow';
import { focusInitial } from './focusInitial';
import { workflowChanges } from './presentation';
import { workflowRefusalOf } from './refusal';
import { WorkflowRefusalAlert } from './WorkflowRefusalAlert';

type Position = WorkflowActionProjection['position'];
export type PinPreview = Extract<Position, { kind: 'not-started' }>['preview'];

export interface StartTaskDialogProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly taskId: string;
  readonly typeTitle: string;
  /** What a start pins now (the projection's preview, read again after a refusal). */
  readonly preview: PinPreview;
  /** The preview the owner confirmed last, when the start was refused because it changed. */
  readonly confirmed?: PinPreview;
  readonly pending: boolean;
  readonly error: unknown;
  /** Its refusals lead to the Repository screen of this Specification. */
  readonly specId?: string | undefined;
  readonly onConfirm: () => void;
  /** The lifecycle actions offered when the Task Type is no longer allowed (when allowed). */
  readonly onCancelTask?: () => void;
  readonly onRemoveTask?: () => void;
}

/**
 * The first start of a Task confirms the binding it pins (Task Type, workflow and revision, first
 * step) and sends the previewed revision. A refusal reuses the dialog, focused on its dismiss: a
 * workflow that changed meanwhile re-opens on the new revision; a Task Type that is no longer allowed
 * offers to cancel or remove the Task (its type cannot change).
 */
export function StartTaskDialog({
  open,
  onOpenChange,
  taskId,
  typeTitle,
  preview,
  confirmed,
  pending,
  error,
  specId,
  onConfirm,
  onCancelTask,
  onRemoveTask,
}: StartTaskDialogProps) {
  const { t } = useTranslation();
  const dismissRef = useRef<HTMLButtonElement>(null);
  const code = error ? workflowRefusalOf(error).code : undefined;
  const changed = code === 'WORKFLOW_DEFINITION_CHANGED' && confirmed !== undefined;
  const typeNotAllowed = code === 'WORKFLOW_TASK_TYPE_NOT_ALLOWED';
  const changes = changed ? workflowChanges(t, confirmed.steps, preview.steps) : [];

  // A refusal moves focus to the harmless dismiss, never to a consequential action.
  useEffect(() => {
    if (open && code) {
      dismissRef.current?.focus();
    }
  }, [open, code]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent closeLabel={t('common.close')} onOpenAutoFocus={focusInitial}>
        <DialogHeader>
          <DialogTitle>{t('workflowExecution.start.title', { id: taskId })}</DialogTitle>
          {typeNotAllowed ? null : (
            <DialogDescription>
              {t('workflowExecution.start.description', { version: preview.version })}
            </DialogDescription>
          )}
        </DialogHeader>
        <DialogBody className="grid gap-4">
          {changed ? (
            <InlineNote
              role="alert"
              tone="attention"
              title={t('workflowExecution.start.changedTitle')}
            >
              {t('workflowExecution.start.changedBody', {
                confirmed: confirmed.version,
                title: preview.title,
                version: preview.version,
              })}
            </InlineNote>
          ) : typeNotAllowed ? (
            <DialogDescription asChild className="text-content-secondary">
              <InlineNote
                role="alert"
                tone="danger"
                title={t('workflowExecution.start.typeNotAllowedTitle', { type: typeTitle })}
              >
                {t('workflowExecution.start.typeNotAllowedBody', { type: typeTitle })}
              </InlineNote>
            </DialogDescription>
          ) : error ? (
            <WorkflowRefusalAlert inDialog error={error} specId={specId} />
          ) : null}
          <DescriptionList>
            <DescriptionList.Item>
              <DescriptionList.Term>{t('workflowExecution.start.taskType')}</DescriptionList.Term>
              <DescriptionList.Detail>{typeTitle}</DescriptionList.Detail>
            </DescriptionList.Item>
            <DescriptionList.Item>
              <DescriptionList.Term>{t('workflowExecution.start.workflow')}</DescriptionList.Term>
              <DescriptionList.Detail>
                {changed && confirmed.version !== preview.version
                  ? t('workflowExecution.start.workflowChanged', {
                      title: preview.title,
                      from: confirmed.version,
                      to: preview.version,
                    })
                  : t('workflowExecution.now.workflow', {
                      title: preview.title,
                      version: preview.version,
                    })}
              </DescriptionList.Detail>
            </DescriptionList.Item>
            {changes.length > 0 ? (
              <DescriptionList.Item>
                <DescriptionList.Term>{t('workflowExecution.start.change')}</DescriptionList.Term>
                <DescriptionList.Detail>
                  <ul className="grid gap-0.5">
                    {changes.map((change) => (
                      <li key={change}>{change}</li>
                    ))}
                  </ul>
                </DescriptionList.Detail>
              </DescriptionList.Item>
            ) : null}
            {typeNotAllowed ? null : (
              <DescriptionList.Item>
                <DescriptionList.Term>
                  {t('workflowExecution.start.firstStep')}
                </DescriptionList.Term>
                <DescriptionList.Detail>
                  <span title={preview.firstStep}>{preview.firstStepTitle}</span>
                </DescriptionList.Detail>
              </DescriptionList.Item>
            )}
          </DescriptionList>
        </DialogBody>
        <DialogFooter>
          <DialogDismiss ref={dismissRef} data-initial-focus="" onClick={() => onOpenChange(false)}>
            {typeNotAllowed ? t('workflowExecution.start.notNow') : t('common.cancel')}
          </DialogDismiss>
          {typeNotAllowed ? (
            <>
              {onCancelTask ? (
                <Button variant="secondary" onClick={onCancelTask}>
                  {t('taskAuthoring.lifecycle.cancel')}
                </Button>
              ) : null}
              {onRemoveTask ? (
                <Button variant="destructive" onClick={onRemoveTask}>
                  {t('taskAuthoring.lifecycle.remove')}
                </Button>
              ) : null}
            </>
          ) : (
            <Button onClick={onConfirm} disabled={pending}>
              {changed
                ? t('workflowExecution.start.startWithVersion', { version: preview.version })
                : t('workflowExecution.start.confirm', { step: preview.firstStepTitle })}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
