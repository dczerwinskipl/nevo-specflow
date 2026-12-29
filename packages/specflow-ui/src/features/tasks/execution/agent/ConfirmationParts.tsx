import { useId, useState, type FormEvent } from 'react';
import type { TFunction } from 'i18next';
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
import type { WorkflowActionProjection } from '@nevo/specflow-contracts/workflow';
import { focusInitial } from '../focusInitial';
import { TextAction } from '../../../../shared/actions';
import { plainMessageText } from '../../../sessions';
import type { NowLinks } from '../StartBlockerLines';
import { WorkflowRefusalAlert } from '../WorkflowRefusalAlert';

export type Confirmation = Extract<
  WorkflowActionProjection['position'],
  { kind: 'awaiting-confirmation' }
>;

/**
 * The owner's messages the agent never got before it finished (D23), before the owner decides, with
 * the way to give them to the step's next attempt: Reject with them as its feedback.
 */
export function NotDeliveredMessages({
  messages,
  onSendBack,
}: {
  readonly messages: readonly string[];
  readonly onSendBack?: () => void;
}) {
  const { t } = useTranslation();

  return (
    <InlineNote tone="attention" data-now-not-delivered="">
      <span className="grid gap-1">
        <span>{t('workflowExecution.confirmation.notDelivered', { count: messages.length })}</span>
        <ul className="grid gap-1">
          {messages.map((message, index) => (
            <li key={index} className="line-clamp-3 whitespace-pre-wrap [overflow-wrap:anywhere]">
              {plainMessageText(message)}
            </li>
          ))}
        </ul>
        {onSendBack ? (
          <span>
            <TextAction onClick={onSendBack}>
              {t('workflowExecution.confirmation.sendBack')}
            </TextAction>
          </span>
        ) : null}
      </span>
    </InlineNote>
  );
}

/** Where Confirm takes the run, in the owner's words: "moves to Review", "completes the workflow". */
function confirmGoesTo(t: TFunction, confirmation: Confirmation): string {
  const { target, targetTitle } = confirmation.proposal.transition;

  return target.kind === 'step'
    ? t('workflowExecution.confirmation.movesTo', { step: targetTitle ?? target.step })
    : t(`workflowExecution.confirmation.ends.${target.outcome}`);
}

/**
 * Where Confirm takes the run, as one short sentence ("Confirming moves to Review."), for a place
 * that keeps to one line; {@link ConfirmApplies} says all that Confirm applies.
 */
export function confirmGoesToLine(t: TFunction, confirmation: Confirmation): string {
  return t('workflowExecution.confirmation.applies', { what: confirmGoesTo(t, confirmation) });
}

/** What Confirm applies, in the owner's words: the drafts it approves and where the run goes. */
export function ConfirmApplies({
  confirmation,
  links,
}: {
  readonly confirmation: Confirmation;
  readonly links: NowLinks;
}) {
  const { t, i18n } = useTranslation();
  const { confirms } = confirmation;
  const drafts = confirms.approvesDrafts ?? [];
  const decisions = confirms.taskDecisions ?? [];
  const goesTo = confirmGoesTo(t, confirmation);
  const parts = [
    drafts.length > 0
      ? t('workflowExecution.confirmation.approvesDrafts', {
          count: drafts.length,
          first: drafts[0],
          last: drafts.at(-1),
        })
      : undefined,
    decisions.length > 0
      ? t('workflowExecution.confirmation.recordsDecisions', { count: decisions.length })
      : undefined,
    goesTo,
  ].filter((part): part is string => part !== undefined);

  return (
    <InlineNote tone="info" data-now-confirm-applies="">
      {t('workflowExecution.confirmation.applies', {
        what: new Intl.ListFormat(i18n.language, { type: 'conjunction' }).format(parts),
      })}
      {links.tasks && (drafts.length > 0 || decisions.length > 0) ? (
        <>
          {' '}
          <TextAction className="ml-1" onClick={links.tasks}>
            {t('workflowExecution.now.seeTasks')}
          </TextAction>
        </>
      ) : null}
    </InlineNote>
  );
}

export interface RejectResultDialogProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly stepTitle: string;
  readonly result: string;
  /** The drafts the agent wrote stay: said only when there are some. */
  readonly keepsDrafts: boolean;
  readonly pending: boolean;
  readonly error: unknown;
  /** Its refusals lead to the Repository screen of this Specification. */
  readonly specId?: string | undefined;
  readonly onSubmit: (feedback: string) => void;
  /** The feedback the field starts with (the owner's messages the agent never got). */
  readonly initialFeedback?: string;
  /** What the owner writes, for a caller that keeps it once the dialog is closed. */
  readonly onFeedbackChange?: (feedback: string) => void;
  /** Why it cannot be sent now, in place of a refusal: the field keeps its text, Reject waits. */
  readonly held?: string | undefined;
  /**
   * A suspension the agent proposed with unfinished work (#328): its own wording, nothing is
   * committed, the same attempt continues with the reason; "Reject and continue" also continues it.
   */
  readonly suspension?: { readonly onSubmitAndContinue: (feedback: string) => void };
}

/**
 * Reject the agent's result: the step goes back to ready to start with the owner's feedback as its
 * hand-off. The feedback is required, so the next attempt knows what to change.
 */
export function RejectResultDialog(props: RejectResultDialogProps) {
  const { t } = useTranslation();

  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent closeLabel={t('common.close')} onOpenAutoFocus={focusInitial}>
        {/* Mounted only while open: every opening starts with an empty field. */}
        {props.open ? <RejectForm {...props} /> : null}
      </DialogContent>
    </Dialog>
  );
}

function RejectForm({
  onOpenChange,
  stepTitle,
  result,
  keepsDrafts,
  pending,
  error,
  specId,
  onSubmit,
  initialFeedback,
  onFeedbackChange,
  held,
  suspension,
}: RejectResultDialogProps) {
  const { t } = useTranslation();
  const formId = useId();
  const [feedback, setFeedback] = useState(initialFeedback ?? '');
  const blocked = feedback.trim() === '' || held !== undefined;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!blocked && !pending) {
      // A held suspension's form submits its primary, Reject and continue.
      (suspension ? suspension.onSubmitAndContinue : onSubmit)(feedback.trim());
    }
  };

  return (
    <>
      <DialogHeader>
        <DialogTitle>
          {suspension
            ? t('workflowExecution.suspension.rejectTitle')
            : t('workflowExecution.confirmation.rejectTitle')}
        </DialogTitle>
        <DialogDescription>
          {t(
            suspension
              ? 'workflowExecution.suspension.rejectDescription'
              : keepsDrafts
                ? 'workflowExecution.confirmation.rejectDescriptionDrafts'
                : 'workflowExecution.confirmation.rejectDescription',
            { step: stepTitle, result },
          )}
        </DialogDescription>
      </DialogHeader>
      <DialogBody>
        <form id={formId} noValidate onSubmit={submit} className="grid gap-4">
          {held !== undefined ? (
            <InlineNote announce="alert" tone="attention">
              {held}
            </InlineNote>
          ) : error ? (
            <WorkflowRefusalAlert inDialog error={error} specId={specId} />
          ) : null}
          <Field>
            <Field.Label>{t('workflowExecution.confirmation.feedbackLabel')}</Field.Label>
            <TextArea
              rows={4}
              value={feedback}
              aria-required
              onChange={(event) => {
                setFeedback(event.target.value);
                onFeedbackChange?.(event.target.value);
              }}
            />
            <Field.Description>
              {suspension
                ? t('workflowExecution.suspension.feedbackHint')
                : t('workflowExecution.confirmation.feedbackHint')}
            </Field.Description>
          </Field>
        </form>
      </DialogBody>
      <DialogFooter>
        <DialogDismiss data-initial-focus="" onClick={() => onOpenChange(false)}>
          {t('common.cancel')}
        </DialogDismiss>
        {suspension ? (
          <>
            <Button
              variant="secondary"
              disabled={blocked || pending}
              onClick={() => {
                if (!blocked && !pending) {
                  onSubmit(feedback.trim());
                }
              }}
            >
              {t('workflowExecution.confirmation.reject')}
            </Button>
            <Button type="submit" form={formId} disabled={blocked || pending} aria-busy={pending}>
              {t('workflowExecution.suspension.rejectAndContinue')}
            </Button>
          </>
        ) : (
          <Button type="submit" form={formId} disabled={blocked || pending} aria-busy={pending}>
            {t('workflowExecution.confirmation.reject')}
          </Button>
        )}
      </DialogFooter>
    </>
  );
}
