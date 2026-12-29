import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react';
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
  Typography,
  cn,
} from '@nevo/ui';
import type { WorkflowActionProjection } from '@nevo/specflow-contracts/workflow';
import { formatList } from '../../../../i18n/formatList';
import { focusInitial } from '../focusInitial';
import { DisclosureToggle, TextAction } from '../../../../shared/actions';
import { useClampOverflow } from '../../../../shared/text-measure/useClampOverflow';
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

/**
 * The one order of the owner's decision wherever it is offered: Confirm, then Reject. A place takes
 * this node and never the two buttons, so no view can turn them around.
 */
export function DecisionActions({
  confirm,
  reject,
}: {
  readonly confirm: ReactNode;
  readonly reject: ReactNode;
}) {
  return (
    <>
      {confirm}
      {reject}
    </>
  );
}

/** Beside why the owner decides again: the way to what is decided now (the result's panel). */
export function SeeCurrentContent({ onOpen }: { readonly onOpen: () => void }) {
  const { t } = useTranslation();

  return (
    <TextAction chevron="navigate" onClick={onOpen}>
      {t('workflowExecution.answer.seeCurrent')}
    </TextAction>
  );
}

/** What the owner's saved Reject says, until it is applied: three lines of it, the rest on request. */
export function SavedFeedback({ feedback }: { readonly feedback: string }) {
  const { t } = useTranslation();
  const [expanded, setExpanded] = useState(false);
  const text = useRef<HTMLParagraphElement>(null);
  const overflowing = useClampOverflow(text, feedback, !expanded);
  const title = t('workflowExecution.answer.yourFeedback');

  return (
    <section aria-label={title} className="grid min-w-0 gap-1.5 pt-2" data-saved-feedback="">
      <Typography as="h3" variant="label-sm" className="text-content-secondary">
        {title}
      </Typography>
      <Typography
        ref={text}
        as="p"
        variant="body-sm"
        className={cn(
          'whitespace-pre-wrap text-content-primary [overflow-wrap:anywhere]',
          !expanded && 'line-clamp-3',
        )}
      >
        {feedback}
      </Typography>
      {overflowing || expanded ? (
        <DisclosureToggle expanded={expanded} onClick={() => setExpanded((open) => !open)}>
          {t(expanded ? 'taskDetails.showLess' : 'taskDetails.showMore')}
        </DisclosureToggle>
      ) : null}
    </section>
  );
}

/**
 * What Confirm applies, as one sentence in every place that offers it: "You will approve 2 tasks and
 * move on to Review.", "After confirming, you will move on to Review."
 */
export function confirmAppliesText(
  t: TFunction,
  language: string,
  { proposal, confirms }: Confirmation,
): string {
  const { target, targetTitle } = proposal.transition;
  const drafts = confirms.approvesDrafts?.length ?? 0;
  const decisions = confirms.taskDecisions?.length ?? 0;
  const parts = [
    drafts > 0 ? t('workflowExecution.confirmation.approvesDrafts', { count: drafts }) : '',
    decisions > 0 ? t('workflowExecution.confirmation.recordsDecisions', { count: decisions }) : '',
    target.kind === 'step'
      ? t('workflowExecution.confirmation.movesTo', { step: targetTitle ?? target.step })
      : t(`workflowExecution.confirmation.ends.${target.outcome}`),
  ].filter(Boolean);
  const what = formatList(parts, language);
  // Where the run goes says nothing of the owner's decision by itself: the sentence names it.
  if (parts.length === 1) {
    return t('workflowExecution.confirmation.appliesGoesTo', { what });
  }

  const sentence = t('workflowExecution.confirmation.applies', { what });

  // In a language without a pronoun the sentence begins with one of the parts.
  return sentence.charAt(0).toLocaleUpperCase(language) + sentence.slice(1);
}

/** What Confirm applies, with the way to the Tasks it concerns. */
export function ConfirmApplies({
  confirmation,
  links,
}: {
  readonly confirmation: Confirmation;
  readonly links: NowLinks;
}) {
  const { t, i18n } = useTranslation();
  const { approvesDrafts, taskDecisions } = confirmation.confirms;

  return (
    <InlineNote tone="info" data-now-confirm-applies="">
      {confirmAppliesText(t, i18n.language, confirmation)}
      {links.tasks && (approvesDrafts?.length || taskDecisions?.length) ? (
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
 * hand-off. The feedback is required, so the next attempt knows what to change. While it is sent the
 * text is fixed and the dialog stays open, so a refusal always finds the text it speaks about.
 */
export function RejectResultDialog(props: RejectResultDialogProps) {
  const { t } = useTranslation();

  return (
    <Dialog
      open={props.open}
      onOpenChange={(open) => (props.pending ? undefined : props.onOpenChange(open))}
    >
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
  // The button that sent it says so and keeps the focus; the other one waits.
  const [pressed, setPressed] = useState<'reject' | 'primary'>('primary');
  // `pending` arrives a moment after the press: a second press before it must not send again.
  const sending = useRef(false);
  useEffect(() => {
    sending.current = pending;
  }, [pending, error]);

  const send = (button: 'reject' | 'primary') => {
    if (blocked || pending || sending.current) {
      return;
    }

    sending.current = true;
    setPressed(button);
    // A held suspension's form submits its primary, Reject and continue.
    (button === 'primary' && suspension ? suspension.onSubmitAndContinue : onSubmit)(
      feedback.trim(),
    );
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    send('primary');
  };

  const stateOf = (button: 'reject' | 'primary') =>
    pending && pressed === button
      ? { 'aria-disabled': true, 'aria-busy': true }
      : { disabled: blocked || pending };
  const labelOf = (button: 'reject' | 'primary', label: string) =>
    pending && pressed === button ? t('workflowExecution.confirmation.rejecting') : label;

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
              readOnly={pending}
              onChange={(event) => {
                setFeedback(event.target.value);
                onFeedbackChange?.(event.target.value);
              }}
            />
            {suspension ? (
              <Field.Description>
                {t('workflowExecution.suspension.feedbackHint')}
              </Field.Description>
            ) : null}
          </Field>
        </form>
      </DialogBody>
      <DialogFooter>
        <DialogDismiss data-initial-focus="" disabled={pending} onClick={() => onOpenChange(false)}>
          {t('common.cancel')}
        </DialogDismiss>
        {suspension ? (
          <>
            <Button variant="secondary" {...stateOf('reject')} onClick={() => send('reject')}>
              {labelOf('reject', t('workflowExecution.confirmation.reject'))}
            </Button>
            <Button type="submit" form={formId} {...stateOf('primary')}>
              {labelOf('primary', t('workflowExecution.suspension.rejectAndContinue'))}
            </Button>
          </>
        ) : (
          <Button type="submit" form={formId} {...stateOf('primary')}>
            {labelOf('primary', t('workflowExecution.confirmation.reject'))}
          </Button>
        )}
      </DialogFooter>
    </>
  );
}
