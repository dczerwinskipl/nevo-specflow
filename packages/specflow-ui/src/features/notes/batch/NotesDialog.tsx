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
  type AgentNotePostponeTarget,
} from '@nevo/specflow-contracts/documents';
import { focusInitial } from '../../tasks/execution/focusInitial';
import { ChangeFailure, type NoteDialogTask } from '../actions/NoteActionDialog';
import type { NotesBatchChange } from './useNotesBatch';

export type NotesDialogKind = NotesBatchChange['kind'];

/** How the owner may settle several notes at once: a Task is given with Give to Task. */
const RESOLUTIONS = ['implemented', 'already-addressed'] as const;
type BatchResolution = (typeof RESOLUTIONS)[number];

export interface NotesDialogProps {
  readonly kind: NotesDialogKind | null;
  /** The notes the change is about: several, or the one of the details. */
  readonly notes: readonly AgentNoteEntry[];
  /** Ticked notes that wait for the owner's decision, which no change of several answers. */
  readonly leftOut?: number;
  readonly tasks: readonly NoteDialogTask[];
  /** Open notes hold the Specification's completion now: one put off for later is due at once. */
  readonly holdsCompletion?: boolean;
  readonly pending: boolean;
  readonly error: Error | null;
  /** The way on when no Task can take the notes: new Tasks for them. */
  readonly onCreateTasks?: () => void;
  readonly onSubmit: (change: NotesBatchChange) => void;
  readonly onOpenChange: (open: boolean) => void;
}

/**
 * What the owner does with notes directly, one or several with the same choice: Give to Task,
 * Postpone (later in this Specification, or outside it), Resolve and Reject. Says first what it
 * means and what is left out. A choice that cannot be made says why where it is offered; a missing
 * field is named when the owner submits, and a failed change keeps what was entered.
 */
export function NotesDialog({ kind, notes, pending, onOpenChange, ...body }: NotesDialogProps) {
  const { t } = useTranslation();
  const open = kind !== null && notes.length > 0;
  // Several notes to postpone, none left out: the title and the choices say it all.
  const undescribed = kind === 'postpone' && notes.length > 1 && !body.leftOut;

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        // Not while the change is sent: its answer then belongs to the dialog in view.
        if (next || !pending) {
          onOpenChange(next);
        }
      }}
    >
      <DialogContent
        closeLabel={t('common.close')}
        onOpenAutoFocus={focusInitial}
        {...(undescribed ? { 'aria-describedby': undefined } : {})}
      >
        {open ? (
          <NotesForm
            key={kind}
            kind={kind}
            notes={notes}
            pending={pending}
            {...body}
            onCancel={() => onOpenChange(false)}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

const fieldOrder = ['task', 'resolution', 'reason'] as const;

function NotesForm({
  kind,
  notes,
  leftOut = 0,
  tasks,
  holdsCompletion = false,
  pending,
  error,
  onCreateTasks,
  onSubmit,
  onCancel,
}: Omit<NotesDialogProps, 'kind' | 'onOpenChange'> & {
  readonly kind: NotesDialogKind;
  readonly onCancel: () => void;
}) {
  const { t } = useTranslation();
  const formId = useId();
  const formRef = useRef<HTMLFormElement>(null);
  const [taskId, setTaskId] = useState('');
  const [resolution, setResolution] = useState<BatchResolution | ''>('');
  const [reason, setReason] = useState('');
  const [submitted, setSubmitted] = useState(false);
  // Only a Task that still works handles a note; the hint says why the others are missing.
  const eligible = tasks.filter((task) => !task.cancelled && !task.finished);
  const noTask = kind === 'plan' && eligible.length === 0;
  const count = notes.length;
  const about = count === 1 ? t('agentNotes.dialog.note', { title: notes[0]!.note.title }) : null;
  // The choices of Postpone explain it, so its dialog is described by the note it is about.
  const description = [
    kind === 'postpone'
      ? about
      : noTask
        ? null
        : t(`agentNotes.batch.${kind}.description`, { count }),
    leftOut > 0 ? t('agentNotes.batch.leftOut', { count: leftOut }) : null,
  ]
    .filter(Boolean)
    .join(' ');
  // Postponed notes come back once no Task has work left: "later" would bring them back at once.
  const noWorkLeft = tasks.length > 0 && eligible.length === 0;
  const alreadyLater = notes.every((entry) => entry.state.postponed?.until === 'later');
  const laterUnavailable = noWorkLeft || holdsCompletion || alreadyLater;
  const [until, setUntil] = useState<AgentNotePostponeTarget>(
    laterUnavailable ? 'outside' : 'later',
  );
  const reasonRequired = kind !== 'postpone' || until === 'outside';
  const text = reason.trim();
  const errors = {
    task: kind === 'plan' && taskId === '' ? t('agentNotes.dialog.taskRequired') : undefined,
    resolution:
      kind === 'resolve' && resolution === '' ? t('agentNotes.dialog.kindRequired') : undefined,
    reason:
      kind !== 'plan' && reasonRequired && text === ''
        ? t('agentNotes.dialog.reasonRequired')
        : undefined,
  };
  const shown = (message: string | undefined) => (submitted ? message : undefined);

  const change = (): NotesBatchChange => {
    switch (kind) {
      case 'plan':
        return { kind, taskIds: [taskId] };
      case 'postpone':
        return { kind, until, ...(text ? { reason: text } : {}) };
      case 'resolve':
        return { kind, resolution: resolution as BatchResolution, reason: text };
      case 'reject':
        return { kind, reason: text };
    }
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (pending || noTask) {
      return;
    }

    setSubmitted(true);
    const first = fieldOrder.find((field) => errors[field]);
    if (first) {
      formRef.current
        ?.querySelector<HTMLElement>(
          `[data-note-field="${first}"]:is(textarea, button), [data-note-field="${first}"] [role="radio"]`,
        )
        ?.focus();

      return;
    }

    onSubmit(change());
  };

  return (
    <>
      <DialogHeader>
        <DialogTitle data-initial-focus="" tabIndex={-1} className="outline-none">
          {t(`agentNotes.batch.${kind}.title`, { count })}
        </DialogTitle>
        {description ? (
          <DialogDescription className="[overflow-wrap:anywhere]">{description}</DialogDescription>
        ) : null}
      </DialogHeader>
      <DialogBody>
        <form ref={formRef} id={formId} noValidate onSubmit={submit} className="grid gap-4">
          {error ? <ChangeFailure inDialog error={error} /> : null}
          {about && kind !== 'postpone' ? (
            <Typography
              variant="body-sm"
              className="text-content-secondary [overflow-wrap:anywhere]"
            >
              {about}
            </Typography>
          ) : null}

          {noTask ? (
            <Typography as="p" variant="body-sm">
              {t('agentNotes.batch.plan.noTasks', { count })}
            </Typography>
          ) : kind === 'plan' ? (
            <Field invalid={Boolean(shown(errors.task))}>
              <Field.Label>{t('agentNotes.dialog.taskLabel')}</Field.Label>
              <Select value={taskId} onValueChange={setTaskId}>
                <SelectTrigger data-note-field="task">
                  <SelectValue placeholder={t('agentNotes.dialog.taskPlaceholder')} />
                </SelectTrigger>
                <SelectContent>
                  {eligible.map((task) => (
                    <SelectItem key={task.id} value={task.id}>
                      {task.title}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {eligible.length < tasks.length ? (
                <Field.Description>{t('agentNotes.batch.plan.taskHint')}</Field.Description>
              ) : null}
              {shown(errors.task) ? <Field.Error>{errors.task}</Field.Error> : null}
            </Field>
          ) : null}

          {kind === 'postpone' ? (
            <RadioGroup
              aria-label={t('agentNotes.batch.postpone.until')}
              value={until}
              onValueChange={(value) => setUntil(value as AgentNotePostponeTarget)}
            >
              <RadioGroupOption
                value="later"
                disabled={laterUnavailable}
                label={t('agentNotes.batch.postpone.later')}
                description={t(
                  noWorkLeft
                    ? 'agentNotes.batch.postpone.noWorkLeft'
                    : holdsCompletion
                      ? 'agentNotes.batch.postpone.atCompletion'
                      : alreadyLater
                        ? 'agentNotes.batch.postpone.alreadyLater'
                        : 'agentNotes.batch.postpone.laterHelp',
                  { count },
                )}
              />
              <RadioGroupOption
                value="outside"
                label={t('agentNotes.batch.postpone.outside')}
                description={t('agentNotes.batch.postpone.outsideHelp', { count })}
              />
            </RadioGroup>
          ) : null}

          {kind === 'resolve' ? (
            <Field invalid={Boolean(shown(errors.resolution))} controlId={`${formId}-how-group`}>
              <Typography as="p" variant="label-md" id={`${formId}-how`}>
                {t('agentNotes.dialog.kindLabel')}
              </Typography>
              <RadioGroup
                data-note-field="resolution"
                aria-labelledby={`${formId}-how`}
                aria-required
                aria-invalid={shown(errors.resolution) ? true : undefined}
                aria-describedby={
                  shown(errors.resolution) ? `${formId}-how-group-error` : undefined
                }
                value={resolution}
                onValueChange={(value) => setResolution(value as BatchResolution)}
              >
                {RESOLUTIONS.map((value) => (
                  <RadioGroupOption
                    key={value}
                    value={value}
                    label={t(`agentNotes.resolution.${value}`)}
                    description={t(`agentNotes.dialog.kinds.${value}`)}
                  />
                ))}
              </RadioGroup>
              {shown(errors.resolution) ? <Field.Error>{errors.resolution}</Field.Error> : null}
            </Field>
          ) : null}

          {kind === 'plan' ? null : (
            <Field invalid={Boolean(shown(errors.reason))}>
              <Field.Label>
                {t(
                  reasonRequired ? 'agentNotes.dialog.reason' : 'agentNotes.dialog.reasonOptional',
                )}
              </Field.Label>
              <TextArea
                data-note-field="reason"
                rows={3}
                value={reason}
                aria-required={reasonRequired || undefined}
                maxLength={AGENT_NOTE_REASON_MAX_LENGTH}
                onChange={(event) => setReason(event.target.value)}
              />
              {shown(errors.reason) ? <Field.Error>{errors.reason}</Field.Error> : null}
            </Field>
          )}
        </form>
      </DialogBody>
      <DialogFooter>
        <DialogDismiss disabled={pending} onClick={onCancel}>
          {t(noTask ? 'common.close' : 'common.cancel')}
        </DialogDismiss>
        {noTask ? (
          onCreateTasks ? (
            <Button onClick={onCreateTasks}>
              {t('agentNotes.batch.createTasks.submit', { count })}
            </Button>
          ) : null
        ) : (
          <Button type="submit" form={formId} disabled={pending}>
            {t(`agentNotes.batch.${kind}.submit`, { count })}
          </Button>
        )}
      </DialogFooter>
    </>
  );
}
