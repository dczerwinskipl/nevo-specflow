import { useEffect, useEffectEvent, useId, useRef, useState, type FormEvent } from 'react';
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
import type { Finding } from '@nevo/specflow-contracts/workflow';
import { focusInitial } from '../focusInitial';
import {
  useAnswerProblemText,
  type AnswerInput,
  type AnswerKind,
  type RefusedAnswer,
} from './FindingAnswerActions';
import { answerOfAttempt, saysTheSame, type OwnAttempt } from './answersModel';
import { FindingStanding, FindingText } from './FindingStanding';

/**
 * The note of a fix (optional) or the reason of a dispute (required). What the person typed stays in
 * the dialog whatever becomes of the save: another answer saved elsewhere is shown before it can be
 * replaced, and once the step ended the text can still be copied.
 */
export function FindingAnswerDialog({
  finding,
  live,
  kind,
  text: initial,
  own,
  current,
  onSave,
  onSaved,
  onClose,
  onCloseAutoFocus,
}: {
  /** The finding as it was when the dialog opened. */
  readonly finding: Finding;
  /** The same finding now; undefined once it is closed. */
  readonly live: Finding | undefined;
  readonly kind: AnswerKind;
  /** The text of the viewer's answer of the same kind. */
  readonly text: string;
  /** The attempt the dialog was opened in, and whether the viewer still works on it. */
  readonly own: OwnAttempt;
  readonly current: boolean;
  /** Saves over the answer shown (`expectedAt`); resolves to what refused it. */
  readonly onSave: (
    answer: AnswerInput,
    expectedAt: string | null,
  ) => Promise<RefusedAnswer | undefined>;
  /** The response was lost, and the finding shows since that the answer was saved. */
  readonly onSaved: () => void;
  readonly onClose: () => void;
  readonly onCloseAutoFocus: (event: Event) => void;
}) {
  const { t } = useTranslation();
  const problemText = useAnswerProblemText();
  const formId = useId();
  const textRef = useRef<HTMLTextAreaElement>(null);
  const [text, setText] = useState(initial);
  const [submitted, setSubmitted] = useState(false);
  const [saving, setSaving] = useState(false);
  const [refused, setRefused] = useState<RefusedAnswer>();
  /** The answer whose response was lost: it may have been saved all the same. */
  const [unconfirmed, setUnconfirmed] = useState<AnswerInput>();
  /** The answer the last save was made over; before one, the answer the dialog opened with. */
  const [seenAt, setSeenAt] = useState(answerOfAttempt(finding, own)?.at ?? null);
  const now = live && answerOfAttempt(live, own);
  const at = live ? (now?.at ?? null) : seenAt;
  const told = (problem: RefusedAnswer['problem']): RefusedAnswer => ({
    problem,
    error: undefined,
    step: own.title,
  });
  const landed =
    !saving && at !== seenAt && unconfirmed !== undefined && saysTheSame(now, unconfirmed);
  // Text typed since stays: the next save replaces the answer that turned out to be saved. Typing
  // never closes the dialog, only the read that shows the answer does.
  const settle = useEffectEvent(() => {
    if (text.trim() === (unconfirmed?.text ?? '')) {
      onSaved();
    }
  });
  useEffect(() => {
    if (landed) {
      settle();
    }
  }, [landed]);
  // What the projection shows meanwhile counts before a save is even tried.
  const problem = saving
    ? undefined
    : !current
      ? told('ended')
      : !live
        ? told('closed')
        : landed
          ? undefined
          : at !== seenAt
            ? told('elsewhere')
            : refused?.problem === 'elsewhere'
              ? { ...refused, problem: 'failed' as const }
              : refused;
  const over = problem?.problem === 'ended' || problem?.problem === 'closed';
  const length = text.trim().length;
  const invalid =
    kind === 'disputed' && length === 0
      ? t('workflowExecution.findings.decision.reasonRequired')
      : length > FINDING_TEXT_MAX_LENGTH
        ? t('workflowExecution.findings.decision.reasonTooLong', {
            max: FINDING_TEXT_MAX_LENGTH,
            current: length,
          })
        : undefined;
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (saving || over) {
      return;
    }

    setSubmitted(true);
    if (invalid) {
      textRef.current?.focus();

      return;
    }

    setSaving(true);
    setSeenAt(at);
    const said = text.trim();
    const answer: AnswerInput =
      kind === 'disputed' ? { kind, text: said } : { kind, ...(said ? { text: said } : {}) };
    const refusal = await onSave(answer, at);
    setSaving(false);
    setUnconfirmed(refusal?.problem === 'unknown' ? answer : undefined);
    setRefused(refusal);
  };

  const dialog = kind === 'disputed' ? 'disputeDialog' : 'noteDialog';

  return (
    <Dialog open onOpenChange={(open) => !open && !saving && onClose()}>
      <DialogContent
        closeLabel={t('common.close')}
        onOpenAutoFocus={focusInitial}
        onCloseAutoFocus={onCloseAutoFocus}
      >
        <DialogHeader>
          <DialogTitle data-initial-focus="" tabIndex={-1} className="outline-none">
            {t(`workflowExecution.findings.answer.${dialog}.title`, { id: finding.id })}
          </DialogTitle>
          <DialogDescription>
            {t(`workflowExecution.findings.answer.${dialog}.hint`)}
          </DialogDescription>
        </DialogHeader>
        <DialogBody>
          <form
            id={formId}
            noValidate
            onSubmit={(event) => void submit(event)}
            className="grid gap-4"
          >
            <div className="grid min-w-0 gap-2">
              <FindingText source={finding.text} size="sm" />
              {problem?.problem === 'elsewhere' && live ? (
                <FindingStanding finding={live} full />
              ) : null}
            </div>
            {problem ? (
              <InlineNote
                tone={over || problem.problem === 'elsewhere' ? 'attention' : 'danger'}
                role="alert"
              >
                {[
                  problemText(problem),
                  problem.problem === 'elsewhere' &&
                    t('workflowExecution.findings.answer.problem.replace'),
                  over && length > 0 && t('workflowExecution.findings.answer.problem.copy'),
                ]
                  .filter(Boolean)
                  .join(' ')}
              </InlineNote>
            ) : null}
            <Field invalid={submitted && !over && invalid !== undefined}>
              <Field.Label>
                {t(
                  kind === 'disputed'
                    ? 'workflowExecution.findings.decision.reason'
                    : 'workflowExecution.findings.answer.noteDialog.label',
                )}
              </Field.Label>
              <TextArea
                ref={textRef}
                rows={3}
                value={text}
                readOnly={over}
                aria-required={kind === 'disputed' || undefined}
                onChange={(event) => setText(event.target.value)}
              />
              {submitted && !over && invalid ? <Field.Error>{invalid}</Field.Error> : null}
            </Field>
          </form>
        </DialogBody>
        <DialogFooter>
          <DialogDismiss disabled={saving} onClick={onClose}>
            {t(over ? 'common.close' : 'common.cancel')}
          </DialogDismiss>
          {over ? null : (
            <Button type="submit" form={formId} disabled={saving}>
              {saving
                ? t('workflowExecution.findings.answer.saving')
                : kind === 'disputed' && initial
                  ? t('workflowExecution.findings.answer.saveReason')
                  : t(`workflowExecution.findings.answer.${dialog}.submit`)}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
