import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Button,
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogDismiss,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Field,
  InlineNote,
  TextArea,
} from '@nevo/ui';
import type { SecuredWork } from '@nevo/specflow-contracts/workflow';
import { RefusalAlert } from '../RefusalAlert';
import { CancelKeepsSetAside } from '../../execution/secured-work/CancelKeepsSetAside';

export type LifecycleDecision = 'approve' | 'hold' | 'cancel' | 'remove';

export interface LifecycleDialogProps {
  /** The Task's Specification: a cancel lists the stashed work it keeps or drops (ADR 0037). */
  readonly specId: string;
  readonly taskId: string;
  /** Undefined: closed. */
  readonly decision: LifecycleDecision | undefined;
  readonly missingContext: readonly string[];
  /** The decision runs (a cancel until its drops are done): neither confirm nor close. */
  readonly pending: boolean;
  readonly error: unknown;
  /** `dropAttemptIds`: a cancel's stashed attempts to drop once the Task is cancelled. */
  readonly onConfirm: (reason: string, dropAttemptIds: readonly string[]) => void;
  readonly onClose: () => void;
}

/** The confirmation of a lifecycle decision: its consequence, a reason where one is recorded. */
export function LifecycleDialog(props: LifecycleDialogProps) {
  const { t } = useTranslation();

  return (
    <Dialog
      open={props.decision !== undefined}
      onOpenChange={(open) => !open && !props.pending && props.onClose()}
    >
      <DialogContent closeLabel={t('common.close')}>
        {props.decision ? <DecisionForm {...props} decision={props.decision} /> : null}
      </DialogContent>
    </Dialog>
  );
}

function DecisionForm({
  specId,
  taskId,
  decision,
  missingContext,
  pending,
  error,
  onConfirm,
  onClose,
}: LifecycleDialogProps & { decision: LifecycleDecision }) {
  const { t } = useTranslation();
  const [reason, setReason] = useState('');
  // A cancel's stashed attempts to drop, captured when their box was checked.
  const [drop, setDrop] = useState<readonly SecuredWork[]>();
  const copy = {
    approve: {
      title: t('taskAuthoring.lifecycle.approveTitle', { id: taskId }),
      description: t('taskAuthoring.lifecycle.approveDescription'),
      confirm: t('taskAuthoring.lifecycle.approve'),
    },
    hold: {
      title: t('taskAuthoring.lifecycle.holdTitle', { id: taskId }),
      description: t('taskAuthoring.lifecycle.holdDescription'),
      confirm: t('taskAuthoring.lifecycle.hold'),
    },
    cancel: {
      title: t('taskAuthoring.lifecycle.cancelTitle', { id: taskId }),
      description: t('taskAuthoring.lifecycle.cancelDescription'),
      confirm: t('taskAuthoring.lifecycle.cancel'),
    },
    remove: {
      title: t('taskAuthoring.lifecycle.removeTitle', { id: taskId }),
      description: t('taskAuthoring.lifecycle.removeDescription'),
      confirm: t('taskAuthoring.lifecycle.remove'),
    },
  }[decision];
  const withReason = decision === 'hold' || decision === 'cancel';
  const destructive = decision === 'cancel' || decision === 'remove';

  return (
    <>
      <DialogHeader>
        <DialogTitle>{copy.title}</DialogTitle>
        <DialogDescription>{copy.description}</DialogDescription>
      </DialogHeader>
      <DialogBody className="grid gap-4">
        {error ? <RefusalAlert inDialog error={error} /> : null}
        {decision === 'approve' && missingContext.length > 0 ? (
          <InlineNote
            tone="attention"
            {...(error ? { icon: null } : {})}
            title={t('taskAuthoring.lifecycle.approveMissing', {
              count: missingContext.length,
              names: missingContext.join(', '),
            })}
          >
            {t('taskAuthoring.lifecycle.approveMissingBody')}
          </InlineNote>
        ) : null}
        {decision === 'cancel' ? (
          <CancelKeepsSetAside
            specId={specId}
            taskId={taskId}
            selected={drop}
            onSelectedChange={setDrop}
            disabled={pending}
          />
        ) : null}
        {withReason ? (
          <Field>
            <Field.Label>{t('taskAuthoring.lifecycle.reasonLabel')}</Field.Label>
            <TextArea rows={3} value={reason} onChange={(event) => setReason(event.target.value)} />
          </Field>
        ) : null}
      </DialogBody>
      <DialogFooter>
        <DialogDismiss onClick={onClose} disabled={pending}>
          {destructive ? t('taskAuthoring.lifecycle.keep') : t('common.cancel')}
        </DialogDismiss>
        <Button
          variant={destructive ? 'destructive' : 'primary'}
          disabled={pending}
          onClick={() =>
            onConfirm(
              reason.trim(),
              (drop ?? []).map((item) => item.attemptId),
            )
          }
        >
          {copy.confirm}
        </Button>
      </DialogFooter>
    </>
  );
}
