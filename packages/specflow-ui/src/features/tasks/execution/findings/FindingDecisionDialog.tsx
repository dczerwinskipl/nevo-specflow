import { useId, useRef, useState, type FormEvent } from 'react';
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
import { FINDING_TEXT_MAX_LENGTH } from '@nevo/specflow-contracts/documents';
import type { DecideFindingResult, Finding } from '@nevo/specflow-contracts/workflow';
import { focusInitial } from '../focusInitial';
import { useWorkflowCommands } from '../useWorkflowCommands';
import type { WorkflowSubjectRef } from '../api';
import { WorkflowRefusalAlert } from '../WorkflowRefusalAlert';
import { FindingText } from './FindingStanding';

export type FindingDecisionKind = 'accept' | 'reject';

/**
 * The owner closes one open finding outside a finish: they accept its risk, or reject it, with a
 * reason. When a decision becomes impossible while the dialog is open (an agent started), it says
 * why and offers no submit; what was typed stays.
 */
export function FindingDecisionDialog({
  subject,
  finding,
  kind,
  holdReason,
  onClose,
  onDecided,
  onCloseAutoFocus,
}: {
  readonly subject: WorkflowSubjectRef;
  readonly finding: Finding;
  readonly kind: FindingDecisionKind;
  readonly holdReason: string | undefined;
  readonly onClose: () => void;
  /** The decision is recorded, with what its commit did. */
  readonly onDecided: (result: DecideFindingResult) => void;
  /** Where focus goes when the dialog closes: the menu that opened it is gone by then. */
  readonly onCloseAutoFocus?: (event: Event) => void;
}) {
  const { t } = useTranslation();
  const { decideFinding } = useWorkflowCommands(subject);
  const formId = useId();
  const reasonRef = useRef<HTMLTextAreaElement>(null);
  const [reason, setReason] = useState('');
  const [submitted, setSubmitted] = useState(false);
  const length = reason.trim().length;
  const problem =
    length === 0
      ? t('workflowExecution.findings.decision.reasonRequired')
      : length > FINDING_TEXT_MAX_LENGTH
        ? t('workflowExecution.findings.decision.reasonTooLong', {
            max: FINDING_TEXT_MAX_LENGTH,
            current: length,
          })
        : undefined;
  const pending = decideFinding.isPending;
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (pending || holdReason !== undefined) {
      return;
    }

    setSubmitted(true);
    if (problem) {
      reasonRef.current?.focus();

      return;
    }

    decideFinding.mutate(
      {
        finding: finding.id,
        state: kind === 'accept' ? 'risk-accepted' : 'rejected',
        reason: reason.trim(),
      },
      { onSuccess: onDecided },
    );
  };

  return (
    <Dialog open onOpenChange={(open) => !open && !pending && onClose()}>
      <DialogContent
        closeLabel={t('common.close')}
        onOpenAutoFocus={focusInitial}
        onCloseAutoFocus={onCloseAutoFocus}
      >
        <DialogHeader>
          <DialogTitle data-initial-focus="" tabIndex={-1} className="outline-none">
            {t(`workflowExecution.findings.decision.${kind}.title`, { id: finding.id })}
          </DialogTitle>
          <DialogDescription>
            {t(`workflowExecution.findings.decision.${kind}.${finding.severity}`)}
          </DialogDescription>
        </DialogHeader>
        <DialogBody>
          <form id={formId} noValidate onSubmit={submit} className="grid gap-4">
            {decideFinding.isError ? (
              <WorkflowRefusalAlert inDialog error={decideFinding.error} />
            ) : null}
            {holdReason ? (
              <InlineNote tone="attention" role="status">
                {holdReason}
              </InlineNote>
            ) : null}
            <FindingText source={finding.text} size="sm" />
            <Field invalid={submitted && problem !== undefined}>
              <Field.Label>{t('workflowExecution.findings.decision.reason')}</Field.Label>
              <TextArea
                ref={reasonRef}
                rows={3}
                value={reason}
                aria-required
                onChange={(event) => setReason(event.target.value)}
              />
              {submitted && problem ? <Field.Error>{problem}</Field.Error> : null}
            </Field>
          </form>
        </DialogBody>
        <DialogFooter>
          <DialogDismiss disabled={pending} onClick={onClose}>
            {t(holdReason ? 'common.close' : 'common.cancel')}
          </DialogDismiss>
          {holdReason ? null : (
            <Button type="submit" form={formId} disabled={pending}>
              {pending
                ? t('workflowExecution.findings.decision.saving')
                : t(`workflowExecution.findings.decision.${kind}.submit`)}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
