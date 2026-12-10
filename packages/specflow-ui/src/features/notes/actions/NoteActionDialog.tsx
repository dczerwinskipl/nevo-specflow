import { useId, useRef, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Alert,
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
  AGENT_NOTE_RESOLUTIONS,
  AGENT_NOTE_TASK_RESOLUTIONS,
  type AgentNoteEntry,
  type AgentNoteResolution,
} from '@nevo/specflow-contracts/documents';
import { isApiError } from '../../../api';
import { apiErrorCode, writeOutcomeUnknown } from '../../../shared/http/apiErrorCode';
import { focusInitial } from '../../tasks/execution/focusInitial';
import type { NoteActionKind } from '../page/NoteDetails';
import type { NoteChangeInput } from './useNoteChange';

/** A Task the dialog may name: the Specification's Tasks with whether they are cancelled. */
export interface NoteDialogTask {
  readonly id: string;
  readonly title: string;
  readonly cancelled: boolean;
}

const SPECIFICATION = '-specification';

const needsTask = (kind: string) =>
  (AGENT_NOTE_TASK_RESOLUTIONS as readonly string[]).includes(kind);

/** The fields in the order the dialog shows them: a failed submit focuses the first invalid one. */
const fieldOrder = ['kind', 'task', 'target', 'reason'] as const;

/** Where focus goes in a field: its chosen or first available option, its picker or its text. */
const focusableIn = (field: string) =>
  `[data-note-field="${field}"]:is(textarea, button), [data-note-field="${field}"] [role="radio"]:not([data-disabled])`;

/** The refusals of a note change the dialog explains in its own words (ADR 0032). */
const refusalKeys = {
  WORKFLOW_NOTE_STATE_INVALID: 'agentNotes.dialog.failed.stateChanged',
  WORKFLOW_SPECIFICATION_ENDED: 'agentNotes.actions.specificationEnded',
  WORKFLOW_SUBJECT_NOT_FOUND: 'agentNotes.dialog.failed.notFound',
} as const;

const refusalKeyOf = (error: Error) => {
  const code = apiErrorCode(error);

  return code !== undefined && code in refusalKeys
    ? refusalKeys[code as keyof typeof refusalKeys]
    : undefined;
};

export interface NoteActionDialogProps {
  readonly action: NoteActionKind | null;
  readonly entry: AgentNoteEntry | undefined;
  readonly tasks: readonly NoteDialogTask[];
  /** The Specification has ended: its notes cannot be changed. */
  readonly specEnded?: boolean;
  /** The change is being sent. */
  readonly pending: boolean;
  /** The last change failed (cleared when a dialog opens). */
  readonly error: Error | null;
  readonly onSubmit: (input: NoteChangeInput) => void;
  readonly onOpenChange: (open: boolean) => void;
}

/**
 * The owner's note actions (#350 S2): Resolve (how, the Task for task-created/updated, a reason),
 * Reject and Reopen (a reason), Change target (a target, an optional reason). What is required is
 * said in the labels before anything is sent; a missing field is named under it when the owner
 * submits. A choice that cannot be made says why where it is offered. It opens on its title (the
 * shared `data-initial-focus`), so no option looks chosen before the owner chooses one. On an ended
 * Specification it only says why nothing can be changed. A refused or failed change is explained in
 * the dialog, with what was entered kept.
 */
export function NoteActionDialog({
  action,
  entry,
  tasks,
  specEnded = false,
  pending,
  error,
  onSubmit,
  onOpenChange,
}: NoteActionDialogProps) {
  const { t } = useTranslation();
  const open = action !== null && entry !== undefined;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent closeLabel={t('common.close')} onOpenAutoFocus={focusInitial}>
        {open && specEnded ? (
          <EndedBody action={action} onDone={() => onOpenChange(false)} />
        ) : open ? (
          <ActionBody
            key={`${action}-${entry.note.id}`}
            action={action}
            entry={entry}
            tasks={tasks}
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

const InitialFocusTitle = ({ children }: { readonly children: string }) => (
  <DialogTitle data-initial-focus="" tabIndex={-1} className="outline-none">
    {children}
  </DialogTitle>
);

/** An ended Specification: the action's title and why it cannot be done, nothing to fill in. */
function EndedBody({
  action,
  onDone,
}: {
  readonly action: NoteActionKind;
  readonly onDone: () => void;
}) {
  const { t } = useTranslation();

  return (
    <>
      <DialogHeader>
        <InitialFocusTitle>{t(`agentNotes.dialog.${action}.title`)}</InitialFocusTitle>
        <DialogDescription>{t('agentNotes.actions.specificationEnded')}</DialogDescription>
      </DialogHeader>
      <DialogFooter>
        <Button variant="secondary" onClick={onDone}>
          {t('common.close')}
        </Button>
      </DialogFooter>
    </>
  );
}

/** Why the change did not happen: a refusal in the dialog's words, else the failure's kind. */
function ChangeFailure({ error }: { readonly error: Error }) {
  const { t } = useTranslation();
  const refusal = refusalKeyOf(error);
  const title = refusal
    ? t(refusal)
    : writeOutcomeUnknown(error)
      ? t('agentNotes.dialog.failed.unconfirmed')
      : isApiError(error)
        ? t(`apiErrors.kind.${error.kind}.title`)
        : t('agentNotes.dialog.failed.generic');

  return (
    <Alert role="alert" tone="attention" title={title}>
      {refusal === 'agentNotes.dialog.failed.stateChanged' ? (
        <Typography as="p" variant="body-sm">
          {t('agentNotes.dialog.failed.stateChangedHelp')}
        </Typography>
      ) : null}
    </Alert>
  );
}

function ActionBody({
  action,
  entry,
  tasks,
  pending,
  error,
  onSubmit,
  onCancel,
}: {
  readonly action: NoteActionKind;
  readonly entry: AgentNoteEntry;
  readonly tasks: readonly NoteDialogTask[];
  readonly pending: boolean;
  readonly error: Error | null;
  readonly onSubmit: (input: NoteChangeInput) => void;
  readonly onCancel: () => void;
}) {
  const { t } = useTranslation();
  const formId = useId();
  const formRef = useRef<HTMLFormElement>(null);
  const [kind, setKind] = useState<AgentNoteResolution | ''>('');
  const [taskId, setTaskId] = useState('');
  const currentTarget = entry.state.target.taskId ?? SPECIFICATION;
  const [target, setTarget] = useState(currentTarget);
  const [reason, setReason] = useState('');
  const [submitted, setSubmitted] = useState(false);
  // Cancelled Tasks are never offered (the Runtime refuses them); the hint says so.
  const eligible = tasks.filter((task) => !task.cancelled);
  const someCancelled = eligible.length < tasks.length;
  const reasonRequired = action !== 'retarget';

  const errors = {
    kind: action === 'resolve' && kind === '' ? t('agentNotes.dialog.kindRequired') : undefined,
    task:
      action === 'resolve' && needsTask(kind) && taskId === ''
        ? t('agentNotes.dialog.taskRequired')
        : undefined,
    target:
      action === 'retarget' && target === currentTarget
        ? t('agentNotes.dialog.sameTarget')
        : undefined,
    reason:
      reasonRequired && reason.trim() === '' ? t('agentNotes.dialog.reasonRequired') : undefined,
  };
  const invalid = Object.values(errors).some(Boolean);
  const input = (): NoteChangeInput => {
    const noteId = entry.note.id;
    const text = reason.trim();
    switch (action) {
      case 'resolve':
        return {
          noteId,
          action,
          fields: {
            resolution: kind as AgentNoteResolution,
            reason: text,
            ...(needsTask(kind) ? { taskId } : {}),
          },
        };
      case 'reject':
      case 'reopen':
        return { noteId, action, fields: { reason: text } };
      case 'retarget':
        return {
          noteId,
          action,
          fields: {
            targetTaskId: target === SPECIFICATION ? null : target,
            ...(text ? { reason: text } : {}),
          },
        };
    }
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (pending) {
      return;
    }

    setSubmitted(true);
    if (invalid) {
      const first = fieldOrder.find((field) => errors[field]);
      formRef.current?.querySelector<HTMLElement>(focusableIn(first ?? 'reason'))?.focus();

      return;
    }

    onSubmit(input());
  };

  const shown = (message: string | undefined) => (submitted ? message : undefined);

  return (
    <>
      <DialogHeader>
        <InitialFocusTitle>{t(`agentNotes.dialog.${action}.title`)}</InitialFocusTitle>
        <DialogDescription>
          {action === 'retarget'
            ? t(`agentNotes.dialog.retarget.description.${entry.state.status}`)
            : t(`agentNotes.dialog.${action}.description`)}
        </DialogDescription>
      </DialogHeader>
      <DialogBody>
        <form ref={formRef} id={formId} noValidate onSubmit={submit} className="grid gap-5">
          <Typography variant="body-sm" className="text-content-secondary [overflow-wrap:anywhere]">
            {t('agentNotes.dialog.note', { title: entry.note.title })}
          </Typography>

          {error ? <ChangeFailure error={error} /> : null}

          {action === 'resolve' ? (
            <Field invalid={Boolean(shown(errors.kind))}>
              <Typography as="p" variant="label-md" id={`${formId}-kind`}>
                {t('agentNotes.dialog.kindLabel')}
              </Typography>
              <RadioGroup
                data-note-field="kind"
                aria-labelledby={`${formId}-kind`}
                aria-required
                value={kind}
                onValueChange={(value) => setKind(value as AgentNoteResolution)}
              >
                {AGENT_NOTE_RESOLUTIONS.map((value) => {
                  const unavailable = needsTask(value) && eligible.length === 0;

                  return (
                    <RadioGroupOption
                      key={value}
                      value={value}
                      disabled={unavailable}
                      label={t(`agentNotes.resolution.${value}`)}
                      description={
                        unavailable
                          ? t('agentNotes.dialog.noTasks')
                          : t(`agentNotes.dialog.kinds.${value}`)
                      }
                    />
                  );
                })}
              </RadioGroup>
              {shown(errors.kind) ? <Field.Error>{errors.kind}</Field.Error> : null}
            </Field>
          ) : null}

          {action === 'resolve' && needsTask(kind) ? (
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
              <Field.Description>
                {t(
                  kind === 'task-created'
                    ? 'agentNotes.dialog.taskCreatedHint'
                    : 'agentNotes.dialog.taskUpdatedHint',
                )}
                {someCancelled ? ` ${t('agentNotes.dialog.cancelledHint')}` : null}
              </Field.Description>
              {shown(errors.task) ? <Field.Error>{errors.task}</Field.Error> : null}
            </Field>
          ) : null}

          {action === 'retarget' ? (
            <Field invalid={Boolean(shown(errors.target))}>
              <Field.Label>{t('agentNotes.dialog.targetLabel')}</Field.Label>
              <Select value={target} onValueChange={setTarget}>
                <SelectTrigger data-note-field="target">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={SPECIFICATION}>
                    {t('agentNotes.dialog.wholeSpecification')}
                  </SelectItem>
                  {/* The current target stays listed (a cancelled one too) so the picker shows it. */}
                  {tasks
                    .filter((task) => !task.cancelled || task.id === currentTarget)
                    .map((task) => (
                      <SelectItem key={task.id} value={task.id} disabled={task.cancelled}>
                        {task.title}
                      </SelectItem>
                    ))}
                </SelectContent>
              </Select>
              {someCancelled ? (
                <Field.Description>{t('agentNotes.dialog.cancelledHint')}</Field.Description>
              ) : null}
              {shown(errors.target) ? <Field.Error>{errors.target}</Field.Error> : null}
            </Field>
          ) : null}

          <Field invalid={Boolean(shown(errors.reason))}>
            <Field.Label>
              {reasonRequired
                ? t('agentNotes.dialog.reason')
                : t('agentNotes.dialog.reasonOptional')}
            </Field.Label>
            <TextArea
              data-note-field="reason"
              rows={3}
              value={reason}
              aria-required={reasonRequired || undefined}
              maxLength={AGENT_NOTE_REASON_MAX_LENGTH}
              onChange={(event) => setReason(event.target.value)}
            />
            <Field.Description>
              {t(
                reasonRequired
                  ? 'agentNotes.dialog.reasonHint'
                  : 'agentNotes.dialog.reasonHintOptional',
              )}
            </Field.Description>
            {shown(errors.reason) ? <Field.Error>{errors.reason}</Field.Error> : null}
          </Field>
        </form>
      </DialogBody>
      <DialogFooter>
        <Button variant="secondary" onClick={onCancel}>
          {t('common.cancel')}
        </Button>
        <Button type="submit" form={formId} disabled={pending}>
          {t(`agentNotes.dialog.${action}.submit`)}
        </Button>
      </DialogFooter>
    </>
  );
}
