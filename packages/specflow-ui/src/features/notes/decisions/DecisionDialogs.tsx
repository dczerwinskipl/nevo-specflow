import { useId, useRef, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Button,
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Field,
  RadioGroup,
  RadioGroupOption,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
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
const RETURN = 'return';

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
  const returnsBlocked = returnBlock !== undefined;
  const [route, setRoute] = useState<string>(
    !current && recommended && !returnsBlocked ? RETURN : IN_PLACE,
  );
  const [step, setStep] = useState(recommended?.step ?? '');
  const [instruction, setInstruction] = useState(current?.instruction ?? '');
  const [submitted, setSubmitted] = useState(false);
  const errors = {
    step:
      route === RETURN && step === '' ? t('agentNotes.decision.dialog.stepRequired') : undefined,
    instruction:
      instruction.trim() === '' ? t('agentNotes.decision.dialog.instructionRequired') : undefined,
  };
  const returning = route === RETURN;
  // Only when nobody would do it by itself is there something for the owner to do.
  const inPlaceHint =
    facts?.executor.kind === 'none' ? t('agentNotes.decision.dialog.inPlaceSession') : undefined;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (pending) {
      return;
    }

    setSubmitted(true);
    if (errors.step || errors.instruction) {
      const selector = errors.instruction
        ? '[data-decide-field="instruction"]'
        : '[data-decide-field="step"]';
      formRef.current?.querySelector<HTMLElement>(selector)?.focus();

      return;
    }

    onSubmit({
      noteId: entry.note.id,
      action: 'decide',
      fields: {
        instruction: instruction.trim(),
        route: returning ? { kind: 'return', step } : { kind: 'in-place' },
      },
    });
  };

  const shown = (message: string | undefined) => (submitted ? message : undefined);

  return (
    <>
      <DialogHeader>
        <InitialFocusTitle>
          {current
            ? t('agentNotes.decision.changeDecision')
            : t('agentNotes.decision.dialog.title')}
        </InitialFocusTitle>
        <DialogDescription className={`[overflow-wrap:anywhere] ${SHORT_VIEWPORT_ONE_LINE}`}>
          {entry.note.title}
        </DialogDescription>
      </DialogHeader>
      <DialogBody>
        <form
          ref={formRef}
          id={formId}
          noValidate
          onSubmit={submit}
          className="grid gap-5 pb-1"
          data-decide-dialog=""
        >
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
            {shown(errors.instruction) ? <Field.Error>{errors.instruction}</Field.Error> : null}
          </Field>

          {returns.length > 0 || inPlaceHint ? (
            <div className="grid gap-2">
              <Typography as="p" variant="label-md" id={`${formId}-route`}>
                {t('agentNotes.decision.dialog.routeLabel')}
              </Typography>
              <RadioGroup
                data-decide-field="route"
                aria-labelledby={`${formId}-route`}
                value={route}
                onValueChange={setRoute}
              >
                <RadioGroupOption
                  value={IN_PLACE}
                  label={t('agentNotes.decision.dialog.inPlace')}
                  {...(inPlaceHint ? { description: inPlaceHint } : {})}
                />
                {returns.length > 0 ? (
                  <RadioGroupOption
                    value={RETURN}
                    disabled={returnsBlocked}
                    label={t('agentNotes.decision.dialog.return')}
                    {...(returnBlock
                      ? {
                          description: t(
                            returnBlock.kind === 'confirmation'
                              ? 'agentNotes.decision.dialog.returnConfirmation'
                              : 'agentNotes.decision.dialog.returnAgentAttempt',
                            { step: returnBlock.step },
                          ),
                        }
                      : {})}
                  />
                ) : null}
              </RadioGroup>
              {returning ? (
                <Field invalid={Boolean(shown(errors.step))} className="pl-7">
                  <Field.Label className="sr-only">
                    {t('agentNotes.decision.dialog.stepLabel')}
                  </Field.Label>
                  <Select value={step} onValueChange={setStep}>
                    <SelectTrigger data-decide-field="step">
                      <SelectValue placeholder={t('agentNotes.decision.dialog.stepLabel')} />
                    </SelectTrigger>
                    <SelectContent>
                      {returns.map((option) => (
                        <SelectItem key={option.step} value={option.step}>
                          {option === recommended
                            ? t('agentNotes.decision.dialog.recommendedStep', {
                                step: option.title,
                              })
                            : option.title}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  {shown(errors.step) ? <Field.Error>{errors.step}</Field.Error> : null}
                </Field>
              ) : null}
            </div>
          ) : null}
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
 * Requires decision (the owner's `escalate` of an open ordinary note): what is to be decided,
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
