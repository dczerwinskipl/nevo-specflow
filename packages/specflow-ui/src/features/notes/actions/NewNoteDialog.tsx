import { useId, useRef, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Button,
  CheckboxField,
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogDismiss,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Field,
  Icon,
  RadioGroup,
  RadioGroupOption,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  TextArea,
  TextInput,
  Typography,
} from '@nevo/ui';
import {
  AGENT_NOTE_BODY_MAX_LENGTH,
  AGENT_NOTE_KINDS,
  AGENT_NOTE_TITLE_MAX_LENGTH,
  type AgentNoteKind,
} from '@nevo/specflow-contracts/documents';
import { productIcons } from '../../../shared/product-icons';
import { focusInitial } from '../../tasks/execution/focusInitial';
import { ChangeFailure, type NoteDialogTask } from './NoteActionDialog';
import { CheckoutBusyNote } from '../decisions/CheckoutBusyNote';
import type { CheckoutBusy } from '../decisions/decisionRequests';
import type { NoteAddInput } from './useNoteAdd';

const SPECIFICATION = '-specification';

export interface NewNoteDialogProps {
  readonly open: boolean;
  /** The Specification's Tasks the note may be about (cancelled ones are never offered). */
  readonly tasks: readonly NoteDialogTask[];
  readonly pending: boolean;
  readonly error: Error | null;
  readonly onSubmit: (input: NoteAddInput) => void;
  readonly onOpenChange: (open: boolean) => void;
  /** An agent Turn holds the checkout: said first, and Add waits (never a refusal after it). */
  readonly busy?: CheckoutBusy;
}

/**
 * New note, the owner's (#328 S2): kind, title, observation, what it is about, and "Needs my
 * decision". A decision request is always about the whole Specification, so choosing it fixes
 * Related to and says why there. What is required is named under a field when the owner submits.
 */
export function NewNoteDialog({ open, pending, onOpenChange, ...props }: NewNoteDialogProps) {
  const { t } = useTranslation();
  const changeOpen = (next: boolean) => {
    if (next || !pending) {
      onOpenChange(next);
    }
  };

  return (
    <Dialog open={open} onOpenChange={changeOpen}>
      <DialogContent closeLabel={t('common.close')} onOpenAutoFocus={focusInitial}>
        {open ? (
          <NewNoteBody pending={pending} onCancel={() => onOpenChange(false)} {...props} />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

function NewNoteBody({
  tasks,
  busy,
  pending,
  error,
  onSubmit,
  onCancel,
}: Omit<NewNoteDialogProps, 'open' | 'onOpenChange'> & { readonly onCancel: () => void }) {
  const { t } = useTranslation();
  const formId = useId();
  const formRef = useRef<HTMLFormElement>(null);
  const [kind, setKind] = useState<AgentNoteKind>('issue');
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [target, setTarget] = useState(SPECIFICATION);
  const [decision, setDecision] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const errors = {
    title: title.trim() === '' ? t('agentNotes.decision.newNote.titleRequired') : undefined,
    body: body.trim() === '' ? t('agentNotes.decision.newNote.bodyRequired') : undefined,
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (pending || busy) {
      return;
    }

    setSubmitted(true);
    const first = errors.title ? 'title' : errors.body ? 'body' : undefined;
    if (first) {
      formRef.current?.querySelector<HTMLElement>(`[data-new-note-field="${first}"]`)?.focus();

      return;
    }

    onSubmit({
      kind,
      title: title.trim(),
      body: body.trim(),
      ...(decision ? { decision: {} } : target === SPECIFICATION ? {} : { targetTaskId: target }),
    });
  };

  const shown = (message: string | undefined) => (submitted ? message : undefined);

  return (
    <>
      <DialogHeader>
        <DialogTitle data-initial-focus="" tabIndex={-1} className="outline-none">
          {t('agentNotes.decision.newNote.title')}
        </DialogTitle>
        <DialogDescription>{t('agentNotes.decision.newNote.description')}</DialogDescription>
      </DialogHeader>
      <DialogBody>
        <form
          ref={formRef}
          id={formId}
          noValidate
          onSubmit={submit}
          className="grid gap-4"
          data-new-note-dialog=""
        >
          {busy ? (
            <CheckoutBusyNote busy={busy} />
          ) : error ? (
            <ChangeFailure inDialog error={error} />
          ) : null}
          <Field controlId={`${formId}-kind-group`}>
            <Typography as="p" variant="label-md" id={`${formId}-kind`}>
              {t('agentNotes.decision.newNote.kindLabel')}
            </Typography>
            <RadioGroup
              aria-labelledby={`${formId}-kind`}
              value={kind}
              onValueChange={(value) => setKind(value as AgentNoteKind)}
              className="flex flex-wrap gap-x-6"
            >
              {AGENT_NOTE_KINDS.map((value) => (
                <RadioGroupOption
                  key={value}
                  value={value}
                  label={
                    <span className="inline-flex items-center gap-1.5">
                      <Icon
                        name={value === 'issue' ? productIcons.noteIssue : productIcons.noteIdea}
                        size="sm"
                        className="text-content-secondary"
                      />
                      {t(`agentNotes.kind.${value}`)}
                    </span>
                  }
                />
              ))}
            </RadioGroup>
          </Field>
          <Field invalid={Boolean(shown(errors.title))}>
            <Field.Label>{t('agentNotes.decision.newNote.titleLabel')}</Field.Label>
            <TextInput
              data-new-note-field="title"
              value={title}
              aria-required
              maxLength={AGENT_NOTE_TITLE_MAX_LENGTH}
              onChange={(event) => setTitle(event.target.value)}
            />
            {shown(errors.title) ? <Field.Error>{errors.title}</Field.Error> : null}
          </Field>
          <Field invalid={Boolean(shown(errors.body))}>
            <Field.Label>{t('agentNotes.decision.newNote.bodyLabel')}</Field.Label>
            <TextArea
              data-new-note-field="body"
              rows={4}
              value={body}
              aria-required
              maxLength={AGENT_NOTE_BODY_MAX_LENGTH}
              onChange={(event) => setBody(event.target.value)}
            />
            <Field.Description>{t('agentNotes.decision.newNote.bodyHint')}</Field.Description>
            {shown(errors.body) ? <Field.Error>{errors.body}</Field.Error> : null}
          </Field>
          <CheckboxField
            checked={decision}
            onCheckedChange={(value) => setDecision(value === true)}
            label={t('agentNotes.decision.newNote.decisionLabel')}
            description={t('agentNotes.decision.newNote.decisionHint')}
          />
          <Field>
            <Field.Label>{t('agentNotes.dialog.targetLabel')}</Field.Label>
            <Select
              value={decision ? SPECIFICATION : target}
              onValueChange={setTarget}
              disabled={decision}
            >
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={SPECIFICATION}>
                  {t('agentNotes.dialog.wholeSpecification')}
                </SelectItem>
                {tasks
                  .filter((task) => !task.cancelled)
                  .map((task) => (
                    <SelectItem key={task.id} value={task.id}>
                      {task.title}
                    </SelectItem>
                  ))}
              </SelectContent>
            </Select>
            {decision ? (
              <Field.Description>{t('agentNotes.decision.newNote.targetForced')}</Field.Description>
            ) : null}
          </Field>
        </form>
      </DialogBody>
      <DialogFooter>
        <DialogDismiss disabled={pending} onClick={onCancel}>
          {t('common.cancel')}
        </DialogDismiss>
        <Button
          type="submit"
          form={formId}
          variant={busy ? 'secondary' : 'primary'}
          disabled={pending || busy !== undefined}
        >
          {t('agentNotes.decision.newNote.submit')}
        </Button>
      </DialogFooter>
    </>
  );
}
