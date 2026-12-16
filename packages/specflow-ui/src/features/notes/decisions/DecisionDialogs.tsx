import { useId, useRef, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Badge,
  Button,
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Field,
  InlineNote,
  RadioGroup,
  RadioGroupOption,
  TextArea,
  Typography,
} from '@nevo/ui';
import {
  AGENT_NOTE_REASON_MAX_LENGTH,
  type AgentNoteEntry,
} from '@nevo/specflow-contracts/documents';
import type { DecisionFacts } from '@nevo/specflow-contracts/workflow';
import { focusInitial } from '../../tasks/execution/focusInitial';
import { ChangeFailure } from '../actions/NoteActionDialog';
import type { NoteChangeInput } from '../actions/useNoteChange';
import type { NoteText } from '../page/useNoteText';
import type { ReturnBlock } from './decisionRequests';

const IN_PLACE = 'in-place';

const InitialFocusTitle = ({ children }: { readonly children: string }) => (
  <DialogTitle data-initial-focus="" tabIndex={-1} className="outline-none">
    {children}
  </DialogTitle>
);

interface ChangeDialogState {
  /** The change is being sent: the dialog cannot be dismissed meanwhile. */
  readonly pending: boolean;
  /** The last change failed (cleared when a dialog opens). */
  readonly error: Error | null;
  readonly onSubmit: (input: NoteChangeInput) => void;
  readonly onOpenChange: (open: boolean) => void;
}

export interface DecideDialogProps extends ChangeDialogState {
  /** The decision request to decide; undefined: closed. */
  readonly entry: AgentNoteEntry | undefined;
  /** The Specification's checkpoints and who carries out a decision in place (its projection). */
  readonly facts: DecisionFacts | undefined;
  /** Why a return cannot be decided now, said where the returns are offered. */
  readonly returnBlock?: ReturnBlock;
  readonly text: NoteText;
}

/** Hidden on a short viewport (a phone with the keyboard open). */
const SHORT_VIEWPORT_HIDDEN = '[@media(max-height:560px)]:hidden';
/** One truncated line on a short viewport. */
const SHORT_VIEWPORT_ONE_LINE = '[@media(max-height:560px)]:truncate';

/**
 * Decide, or Change decision (#328 S2): where the decision is carried out, then the instruction
 * (required). The checkpoints are the run's legal returns as plain options, the agent's
 * recommendation first and preselected, right under the instruction (so it stays in view on a
 * phone while the instruction is typed);
 * what every return does is said once under them, and only In place, whose effect differs, says who
 * carries it out. A return that cannot be taken now (a result waits for confirmation, an agent's
 * attempt is open) is said where the returns are, before anything is sent. A return done already is
 * a fact; changing the decision defaults to In place (only the instruction changes).
 */
export function DecideDialog({ entry, ...props }: DecideDialogProps) {
  const { t } = useTranslation();
  const open = entry !== undefined;
  const changeOpen = (next: boolean) => {
    if (next || !props.pending) {
      props.onOpenChange(next);
    }
  };

  return (
    <Dialog open={open} onOpenChange={changeOpen}>
      <DialogContent closeLabel={t('common.close')} onOpenAutoFocus={focusInitial}>
        {entry ? <DecideBody key={entry.note.id} entry={entry} {...props} /> : null}
      </DialogContent>
    </Dialog>
  );
}

function DecideBody({
  entry,
  facts,
  returnBlock,
  text,
  pending,
  error,
  onSubmit,
  onOpenChange,
}: Omit<DecideDialogProps, 'entry'> & { readonly entry: AgentNoteEntry }) {
  const { t } = useTranslation();
  const formId = useId();
  const formRef = useRef<HTMLFormElement>(null);
  const decision = entry.state.decision;
  const current = decision?.current;
  const recommendedStep = decision?.escalation?.recommendedReturn?.step;
  const returns = facts?.returns ?? [];
  const recommended = returns.find((option) => option.step === recommendedStep);
  // The recommendation leads; the other checkpoints follow In place in the workflow's order.
  const others = returns.filter((option) => option !== recommended);
  const returnsBlocked = returnBlock !== undefined;
  const [route, setRoute] = useState(
    current ? IN_PLACE : recommended && !returnsBlocked ? recommended.step : '',
  );
  const [instruction, setInstruction] = useState(current?.instruction ?? '');
  const [submitted, setSubmitted] = useState(false);
  const errors = {
    route: route === '' ? t('agentNotes.decision.dialog.routeRequired') : undefined,
    instruction:
      instruction.trim() === '' ? t('agentNotes.decision.dialog.instructionRequired') : undefined,
  };
  const returning = route !== '' && route !== IN_PLACE;
  const executor = facts?.executor;
  const inPlaceHint = current
    ? t('agentNotes.decision.dialog.inPlaceChange')
    : executor?.kind === 'step'
      ? t('agentNotes.decision.dialog.inPlaceStep', { step: executor.title })
      : executor?.held
        ? t(
            executor.held.reason === 'awaiting-confirmation'
              ? 'agentNotes.decision.dialog.inPlaceAwaitingConfirmation'
              : 'agentNotes.decision.dialog.inPlacePersonWorking',
            { step: executor.held.title },
          )
        : executor?.until
          ? t('agentNotes.decision.dialog.inPlaceNoStep', { step: executor.until.title })
          : executor
            ? t('agentNotes.decision.dialog.inPlaceNoStepEnd')
            : undefined;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (pending) {
      return;
    }

    setSubmitted(true);
    if (errors.route || errors.instruction) {
      const selector = errors.route
        ? '[data-decide-field="route"] [role="radio"]:not([data-disabled])'
        : '[data-decide-field="instruction"]';
      formRef.current?.querySelector<HTMLElement>(selector)?.focus();

      return;
    }

    onSubmit({
      noteId: entry.note.id,
      action: 'decide',
      fields: {
        instruction: instruction.trim(),
        route: returning ? { kind: 'return', step: route } : { kind: 'in-place' },
      },
    });
  };

  const shown = (message: string | undefined) => (submitted ? message : undefined);
  const returnOption = (option: (typeof returns)[number]) => (
    <RadioGroupOption
      key={option.step}
      value={option.step}
      disabled={returnsBlocked}
      label={
        <span className="inline-flex flex-wrap items-center gap-2">
          {t('agentNotes.decision.dialog.returnTo', { step: option.title })}
          {option === recommended ? (
            <Badge tone={returnsBlocked ? 'neutral' : 'info'}>
              {t('agentNotes.decision.dialog.recommended')}
            </Badge>
          ) : null}
        </span>
      }
    />
  );

  return (
    <>
      <DialogHeader>
        <InitialFocusTitle>
          {current
            ? t('agentNotes.decision.changeDecision')
            : t('agentNotes.decision.dialog.title')}
        </InitialFocusTitle>
        {/* A short viewport (a phone with the keyboard open) keeps the instruction and the
            recommended checkpoint in view together: the description, behind the dialog already,
            steps aside, and the note's title keeps one truncated line. */}
        <DialogDescription className={SHORT_VIEWPORT_HIDDEN}>
          {current
            ? t('agentNotes.decision.dialog.changeDescription')
            : t('agentNotes.decision.dialog.description')}
        </DialogDescription>
      </DialogHeader>
      <DialogBody>
        <form
          ref={formRef}
          id={formId}
          noValidate
          onSubmit={submit}
          className="grid gap-5"
          data-decide-dialog=""
        >
          <Typography
            variant="body-sm"
            className={`text-content-secondary [overflow-wrap:anywhere] ${SHORT_VIEWPORT_ONE_LINE}`}
          >
            {t('agentNotes.dialog.note', { title: entry.note.title })}
          </Typography>

          {entry.state.target.taskId !== undefined && !decision ? (
            <InlineNote tone="info">{t('agentNotes.decision.dialog.scopePromotion')}</InlineNote>
          ) : null}

          {error ? <ChangeFailure error={error} /> : null}

          <Field invalid={Boolean(shown(errors.instruction))}>
            <Field.Label>{t('agentNotes.decision.dialog.instruction')}</Field.Label>
            <TextArea
              data-decide-field="instruction"
              rows={3}
              value={instruction}
              aria-required
              maxLength={AGENT_NOTE_REASON_MAX_LENGTH}
              onChange={(event) => setInstruction(event.target.value)}
            />
            <Field.Description>{t('agentNotes.decision.dialog.instructionHint')}</Field.Description>
            {shown(errors.instruction) ? <Field.Error>{errors.instruction}</Field.Error> : null}
          </Field>

          <Field invalid={Boolean(shown(errors.route))} controlId={`${formId}-route-group`}>
            <Typography as="p" variant="label-md" id={`${formId}-route`}>
              {t('agentNotes.decision.dialog.routeLabel')}
            </Typography>
            {current?.route.kind === 'return' ? (
              <Typography as="p" variant="body-sm" className="text-content-secondary">
                {t('agentNotes.decision.dialog.alreadyReturned', {
                  step: current.route.title ?? current.route.step,
                  time: text.time(current.at),
                })}
              </Typography>
            ) : null}
            {returnBlock && returns.length > 0 ? (
              <InlineNote tone="attention" icon="circle-alert" data-decide-returns-blocked="">
                {t(
                  returnBlock.kind === 'confirmation'
                    ? 'agentNotes.decision.dialog.returnConfirmation'
                    : 'agentNotes.decision.dialog.returnAgentAttempt',
                  { step: returnBlock.step },
                )}
              </InlineNote>
            ) : null}
            <RadioGroup
              data-decide-field="route"
              aria-labelledby={`${formId}-route`}
              aria-required
              aria-invalid={shown(errors.route) ? true : undefined}
              aria-describedby={shown(errors.route) ? `${formId}-route-group-error` : undefined}
              value={route}
              onValueChange={setRoute}
            >
              {recommended ? returnOption(recommended) : null}
              <RadioGroupOption
                value={IN_PLACE}
                label={t('agentNotes.decision.dialog.inPlace')}
                {...(inPlaceHint ? { description: inPlaceHint } : {})}
              />
              {others.map(returnOption)}
            </RadioGroup>
            {returns.length > 0 ? (
              <Field.Description>{t('agentNotes.decision.dialog.returnsCommon')}</Field.Description>
            ) : null}
            {shown(errors.route) ? <Field.Error>{errors.route}</Field.Error> : null}
          </Field>
        </form>
      </DialogBody>
      <DialogFooter>
        <Button variant="secondary" disabled={pending} onClick={() => onOpenChange(false)}>
          {t('common.cancel')}
        </Button>
        <Button type="submit" form={formId} disabled={pending}>
          {returning
            ? t('agentNotes.decision.dialog.submitReturn')
            : t('agentNotes.decision.dialog.submit')}
        </Button>
      </DialogFooter>
    </>
  );
}

export interface EscalateDialogProps extends ChangeDialogState {
  /** The open ordinary note to turn into a decision request; undefined: closed. */
  readonly entry: AgentNoteEntry | undefined;
}

/**
 * Ask for my decision (the owner's `escalate` of an open ordinary note): what is to be decided,
 * required. The note becomes a decision request about the whole Specification, and completion waits
 * for it.
 */
export function EscalateDialog({
  entry,
  pending,
  error,
  onSubmit,
  onOpenChange,
}: EscalateDialogProps) {
  const { t } = useTranslation();
  const changeOpen = (next: boolean) => {
    if (next || !pending) {
      onOpenChange(next);
    }
  };

  return (
    <Dialog open={entry !== undefined} onOpenChange={changeOpen}>
      <DialogContent closeLabel={t('common.close')} onOpenAutoFocus={focusInitial}>
        {entry ? (
          <EscalateBody
            key={entry.note.id}
            entry={entry}
            pending={pending}
            error={error}
            onSubmit={onSubmit}
            onCancel={() => onOpenChange(false)}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

function EscalateBody({
  entry,
  pending,
  error,
  onSubmit,
  onCancel,
}: Omit<ChangeDialogState, 'onOpenChange'> & {
  readonly entry: AgentNoteEntry;
  readonly onCancel: () => void;
}) {
  const { t } = useTranslation();
  const formId = useId();
  const [reason, setReason] = useState('');
  const [submitted, setSubmitted] = useState(false);
  const invalid = reason.trim() === '';
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (pending) {
      return;
    }

    setSubmitted(true);
    if (!invalid) {
      onSubmit({ noteId: entry.note.id, action: 'escalate', fields: { reason: reason.trim() } });
    }
  };

  return (
    <>
      <DialogHeader>
        <InitialFocusTitle>{t('agentNotes.decision.escalate.title')}</InitialFocusTitle>
        <DialogDescription>{t('agentNotes.decision.escalate.description')}</DialogDescription>
      </DialogHeader>
      <DialogBody>
        <form id={formId} noValidate onSubmit={submit} className="grid gap-5">
          <Typography variant="body-sm" className="text-content-secondary [overflow-wrap:anywhere]">
            {t('agentNotes.dialog.note', { title: entry.note.title })}
          </Typography>
          {error ? <ChangeFailure error={error} /> : null}
          <Field invalid={submitted && invalid}>
            <Field.Label>{t('agentNotes.decision.escalate.reasonLabel')}</Field.Label>
            <TextArea
              rows={3}
              value={reason}
              aria-required
              maxLength={AGENT_NOTE_REASON_MAX_LENGTH}
              onChange={(event) => setReason(event.target.value)}
            />
            <Field.Description>{t('agentNotes.decision.escalate.reasonHint')}</Field.Description>
            {submitted && invalid ? (
              <Field.Error>{t('agentNotes.decision.escalate.reasonRequired')}</Field.Error>
            ) : null}
          </Field>
        </form>
      </DialogBody>
      <DialogFooter>
        <Button variant="secondary" disabled={pending} onClick={onCancel}>
          {t('common.cancel')}
        </Button>
        <Button type="submit" form={formId} disabled={pending}>
          {t('agentNotes.decision.escalate.submit')}
        </Button>
      </DialogFooter>
    </>
  );
}
