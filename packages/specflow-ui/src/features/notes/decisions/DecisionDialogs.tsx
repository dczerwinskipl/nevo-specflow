import { useId, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Badge,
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
  /** The Specification's checkpoints a decision may return to (its projection). */
  readonly facts: DecisionFacts | undefined;
  /** Why a return cannot be decided now, said where the returns are offered. */
  readonly returnBlock?: ReturnBlock;
}

/** One truncated line on a short viewport. */
const SHORT_VIEWPORT_ONE_LINE = '[@media(max-height:560px)]:truncate';

/**
 * Decide, or Change decision (#328 S2): what the agent should do (required), then whether the work
 * goes back to an earlier step. What the agent recommends can be inserted as the answer, and its
 * route is marked and chosen from the start; sent unchanged, it is recorded as the agent's
 * recommendation. A return that cannot be taken now stays visible and says what to do first. Changing
 * a decision starts without going back: a return done already is a fact.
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

/** A choice's name, with the badge when it is what the agent recommends. */
function Marked({
  recommended,
  children,
}: {
  readonly recommended: boolean;
  readonly children: ReactNode;
}) {
  const { t } = useTranslation();

  return recommended ? (
    <span className="inline-flex flex-wrap items-center gap-x-2 gap-y-1">
      {children}
      <Badge tone="info">{t('agentNotes.decision.dialog.recommendedBadge')}</Badge>
    </span>
  ) : (
    children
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
  const escalation = decision?.escalation;
  // Absent on requests stored before it; `none`: the agent says that it recommends nothing.
  const recommendation =
    typeof escalation?.recommendation === 'object' ? escalation.recommendation : undefined;
  const recommendedStep = escalation?.recommendedReturn?.step;
  const returns = facts?.returns ?? [];
  const recommended = returns.find((option) => option.step === recommendedStep);
  const returnsBlocked = returnBlock !== undefined;
  // What the owner chose. Until they change something, the start follows what the projection says, also
  // when it arrives after the dialog opened.
  const [chosenRoute, setRoute] = useState<string>();
  const [chosenStep, setStep] = useState<string>();
  const route = chosenRoute ?? (!current && recommended && !returnsBlocked ? RETURN : IN_PLACE);
  const step = chosenStep ?? recommended?.step ?? '';
  // Left to the agent, a decision has no words of the owner to start from.
  const [instruction, setInstruction] = useState(
    current?.answer === 'delegated' ? '' : (current?.instruction ?? ''),
  );
  const [submitted, setSubmitted] = useState(false);
  const errors = {
    step:
      route === RETURN && step === '' ? t('agentNotes.decision.dialog.stepRequired') : undefined,
    instruction:
      instruction.trim() === '' ? t('agentNotes.decision.dialog.instructionRequired') : undefined,
  };
  const returning = route === RETURN;
  const recommendsStay = recommendation !== undefined && recommendedStep === undefined;
  // The agent's own words and route: recorded as its recommendation.
  const asRecommended =
    instruction.trim() === recommendation?.text.trim() &&
    (returning ? step === recommendedStep : recommendsStay);
  // The recommended step leads the list.
  const steps = recommended
    ? [recommended, ...returns.filter((option) => option !== recommended)]
    : returns;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (pending) {
      return;
    }

    setSubmitted(true);
    // Blocked since it was chosen: the option says what to do first.
    if (returning && returnsBlocked) {
      formRef.current?.querySelector<HTMLElement>(`[value="${IN_PLACE}"]`)?.focus();

      return;
    }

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
      fields:
        asRecommended && escalation
          ? { answer: 'recommendation', escalation: escalation.eventId }
          : {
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
          className="grid gap-4"
          data-decide-dialog=""
        >
          {error ? <ChangeFailure inDialog error={error} /> : null}

          <div className="grid gap-3">
            {recommendation ? (
              <div className="flex items-start justify-between gap-3" data-decide-recommendation="">
                <div className="grid min-w-0 gap-1 self-center [overflow-wrap:anywhere]">
                  <Typography as="p" variant="body-sm">
                    {t('agentNotes.decision.dialog.agentRecommends', { text: recommendation.text })}
                  </Typography>
                  {/* The reason for a step is in the list, at that step. */}
                  {recommendsStay ? (
                    <Typography
                      as="p"
                      variant="body-sm"
                      className="text-content-secondary"
                      data-recommendation-reason=""
                    >
                      {recommendation.reason}
                    </Typography>
                  ) : null}
                </div>
                <Button
                  size="sm"
                  variant="secondary"
                  className="shrink-0"
                  aria-label={t('agentNotes.decision.dialog.insertLabel')}
                  onClick={() => setInstruction(recommendation.text)}
                >
                  {t('agentNotes.decision.dialog.insert')}
                </Button>
              </div>
            ) : null}
            <Field invalid={Boolean(shown(errors.instruction))}>
              <Field.Label>{t('agentNotes.decision.dialog.instruction')}</Field.Label>
              <TextArea
                data-decide-field="instruction"
                rows={3}
                value={instruction}
                aria-required
                maxLength={AGENT_NOTE_REASON_MAX_LENGTH}
                onChange={(event) => {
                  setInstruction(event.target.value);
                  setRoute(route);
                }}
              />
              {shown(errors.instruction) ? <Field.Error>{errors.instruction}</Field.Error> : null}
            </Field>
          </div>

          {returns.length > 0 ? (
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
                  label={
                    <Marked recommended={recommendsStay}>
                      {t('agentNotes.decision.dialog.inPlace')}
                    </Marked>
                  }
                />
                <RadioGroupOption
                  value={RETURN}
                  disabled={returnsBlocked}
                  label={
                    <Marked recommended={recommended !== undefined}>
                      {t('agentNotes.decision.dialog.return')}
                    </Marked>
                  }
                  {...(returnBlock
                    ? {
                        description:
                          returnBlock.kind === 'agent-working'
                            ? t('agentNotes.decision.dialog.returnAgentWorking')
                            : t(
                                returnBlock.kind === 'confirmation'
                                  ? returnBlock.answered
                                    ? 'agentNotes.decision.dialog.returnAnswered'
                                    : 'agentNotes.decision.dialog.returnConfirmation'
                                  : 'agentNotes.decision.dialog.returnAgentAttempt',
                                { step: returnBlock.step },
                              ),
                      }
                    : {})}
                />
              </RadioGroup>
              {returning && !returnsBlocked ? (
                <Field invalid={Boolean(shown(errors.step))} className="pl-7">
                  <Field.Label className="sr-only">
                    {t('agentNotes.decision.dialog.stepLabel')}
                  </Field.Label>
                  <Select value={step} onValueChange={setStep}>
                    <SelectTrigger data-decide-field="step">
                      {/* The option above has the badge: the chosen step is only its name. */}
                      <SelectValue placeholder={t('agentNotes.decision.dialog.stepLabel')}>
                        {returns.find((option) => option.step === step)?.title}
                      </SelectValue>
                    </SelectTrigger>
                    <SelectContent>
                      {steps.map((option) => (
                        <SelectItem
                          key={option.step}
                          value={option.step}
                          {...(option === recommended && recommendation
                            ? { description: recommendation.reason }
                            : {})}
                        >
                          <Marked recommended={option === recommended}>{option.title}</Marked>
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
        <DialogDismiss disabled={pending} onClick={() => onOpenChange(false)}>
          {t('common.cancel')}
        </DialogDismiss>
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
        <form id={formId} noValidate onSubmit={submit} className="grid gap-4">
          {error ? <ChangeFailure inDialog error={error} /> : null}
          <Typography variant="body-sm" className="text-content-secondary [overflow-wrap:anywhere]">
            {t('agentNotes.dialog.note', { title: entry.note.title })}
          </Typography>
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
        <DialogDismiss disabled={pending} onClick={onCancel}>
          {t('common.cancel')}
        </DialogDismiss>
        <Button type="submit" form={formId} disabled={pending}>
          {t('agentNotes.decision.escalate.submit')}
        </Button>
      </DialogFooter>
    </>
  );
}
