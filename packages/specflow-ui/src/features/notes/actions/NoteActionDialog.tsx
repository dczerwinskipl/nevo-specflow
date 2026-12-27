import { useId, useRef, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Alert,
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
import { Link } from '@tanstack/react-router';
import { isApiError } from '../../../api';
import { useApplicationCollection } from '../../../app/navigation/ApplicationLocation';
import { apiErrorCode, writeOutcomeUnknown } from '../../../shared/http/apiErrorCode';
import { refusalMessageKey, taskRefusalOf } from '../../tasks/authoring/refusal';
import { focusInitial } from '../../tasks/execution/focusInitial';
import type { NoteDialogActionKind } from '../page/noteActionKinds';
import type { NoteChangeInput } from './useNoteChange';

/** A Task a dialog may name: the Specification's Tasks with what they can still take. */
export interface NoteDialogTask {
  readonly id: string;
  readonly title: string;
  readonly cancelled: boolean;
  /** Its workflow has ended: no agent of it will handle another note. */
  readonly finished: boolean;
}

const SPECIFICATION = '-specification';

const needsTask = (kind: string) =>
  (AGENT_NOTE_TASK_RESOLUTIONS as readonly string[]).includes(kind);

/** The fields in the order the dialog shows them: a failed submit focuses the first invalid one. */
const fieldOrder = ['kind', 'task', 'target', 'reason'] as const;

/** Where focus goes in a field: its chosen or first available option, its picker or its text. */
const focusableIn = (field: string) =>
  `[data-note-field="${field}"]:is(textarea, button), [data-note-field="${field}"] [role="radio"]:not([data-disabled])`;

/**
 * The refusals of a note change the dialog explains in its own words (ADR 0032): the note's state,
 * a note or Task gone, the chosen Task no longer open (cancelled or removed since the dialog
 * opened: the only input the dialog cannot check itself), and the agent's uncommitted work (whose
 * Retry commit is on the Overview, not here).
 */
const noteRefusalKeys = {
  WORKFLOW_NOTE_STATE_INVALID: 'agentNotes.dialog.failed.stateChanged',
  WORKFLOW_NOTE_CHANGED: 'agentNotes.dialog.failed.stateChanged',
  WORKFLOW_STATE_CONFLICT: 'agentNotes.dialog.failed.stateChanged',
  WORKFLOW_SPECIFICATION_ENDED: 'agentNotes.actions.specificationEnded',
  WORKFLOW_SUBJECT_NOT_FOUND: 'agentNotes.dialog.failed.notFound',
  WORKFLOW_INPUT_INVALID: 'agentNotes.dialog.failed.taskNotOpen',
  WORKFLOW_ATTEMPT_COMMIT_REQUIRED: 'agentNotes.dialog.failed.attemptCommitRequired',
} as const;

/**
 * Why a refused change did not happen: the note's own refusals, else the Task authoring mapping
 * shared by the Specification's writes (busy while an agent works, the project lock, …).
 */
const refusalKeyOf = (error: Error) => {
  const code = apiErrorCode(error);
  if (code === undefined) {
    return undefined;
  }

  return code in noteRefusalKeys
    ? noteRefusalKeys[code as keyof typeof noteRefusalKeys]
    : refusalMessageKey(taskRefusalOf(error));
};

export interface NoteActionDialogProps {
  readonly action: NoteDialogActionKind | null;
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

  // Not dismissible while the change is pending (as the Sessions dialogs): its answer then always
  // belongs to the dialog in view, never to a note chosen since.
  const changeOpen = (next: boolean) => {
    if (next || !pending) {
      onOpenChange(next);
    }
  };

  return (
    <Dialog open={open} onOpenChange={changeOpen}>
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
  readonly action: NoteDialogActionKind;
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

/**
 * Why the change did not happen: a refusal in the dialog's words, else the failure's kind. A
 * refusal because an agent Turn holds the checkout links its Session (#328 S2).
 */
export function ChangeFailure({
  error,
  inDialog = false,
}: {
  readonly error: Error;
  /** The status of a dialog has no box of its own. */
  readonly inDialog?: boolean;
}) {
  const { t } = useTranslation();
  const collection = useApplicationCollection();
  const busySession = taskRefusalOf(error).busySessionId;
  // A lost answer first: pressing again repeats the same change (replayed, never applied twice).
  const unconfirmed = writeOutcomeUnknown(error);
  const refusal = unconfirmed ? undefined : refusalKeyOf(error);
  const title = unconfirmed
    ? t('agentNotes.dialog.failed.unconfirmed')
    : refusal
      ? t(refusal)
      : isApiError(error)
        ? t(`apiErrors.kind.${error.kind}.title`)
        : t('agentNotes.dialog.failed.generic');

  const Message = inDialog ? InlineNote : Alert;

  return (
    <Message role="alert" tone="attention" title={title}>
      {refusal === 'agentNotes.dialog.failed.stateChanged' ? (
        <Typography as="p" variant="body-sm">
          {t('agentNotes.dialog.failed.stateChangedHelp')}
        </Typography>
      ) : null}
      {busySession ? (
        <Link
          to="/sessions/$sessionId"
          params={{ sessionId: busySession }}
          search={{ collection }}
          className="text-body-sm font-medium text-content-link underline-offset-2 hover:underline"
        >
          {t('agentNotes.decision.openSession')}
        </Link>
      ) : null}
    </Message>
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
  readonly action: NoteDialogActionKind;
  readonly entry: AgentNoteEntry;
  readonly tasks: readonly NoteDialogTask[];
  readonly pending: boolean;
  readonly error: Error | null;
  readonly onSubmit: (input: NoteChangeInput) => void;
  readonly onCancel: () => void;
}) {
  const { t } = useTranslation();
  const [kind, setKind] = useState<AgentNoteResolution | ''>('');
  // A decision request's Resolve and Reject (no decision needed, a decision given is cleared) say
  // what they mean for it (#328 S2). Resolve says it for the chosen outcome: the owner settles it,
  // or the chosen Task's agent does and completion waits for that.
  const decision = entry.state.decision;
  const decisionText =
    decision && (action === 'resolve' || action === 'reject')
      ? {
          title: t(`agentNotes.decision.${action}.title`),
          description:
            action === 'reject'
              ? t('agentNotes.decision.reject.description')
              : kind === ''
                ? t('agentNotes.decision.resolve.choose')
                : needsTask(kind)
                  ? t('agentNotes.decision.resolve.task')
                  : decision.current
                    ? t('agentNotes.decision.resolve.decided')
                    : t('agentNotes.decision.resolve.awaiting'),
        }
      : undefined;
  const formId = useId();
  const formRef = useRef<HTMLFormElement>(null);
  const [taskId, setTaskId] = useState('');
  // The recorded target: a note that fell back to the Specification (its Task was removed,
  // cancelled or finished) may be moved to the Specification explicitly, as the Engine compares.
  const currentTarget = entry.state.fallback?.taskId ?? entry.state.target.taskId ?? SPECIFICATION;
  const [target, setTarget] = useState(currentTarget);
  const [reason, setReason] = useState('');
  const [submitted, setSubmitted] = useState(false);
  // No agent of a cancelled or finished Task handles a note, so none is offered (the Runtime
  // refuses them); the hint says so.
  const eligible = tasks.filter((task) => !task.cancelled && !task.finished);
  const someEnded = eligible.length < tasks.length;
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
        <InitialFocusTitle>
          {decisionText?.title ?? t(`agentNotes.dialog.${action}.title`)}
        </InitialFocusTitle>
        <DialogDescription>
          {decisionText
            ? decisionText.description
            : action === 'retarget'
              ? t(
                  `agentNotes.dialog.retarget.description.${entry.state.status === 'rejected' ? 'rejected' : 'done'}`,
                )
              : t(`agentNotes.dialog.${action}.description`)}
        </DialogDescription>
      </DialogHeader>
      <DialogBody>
        <form ref={formRef} id={formId} noValidate onSubmit={submit} className="grid gap-4">
          {error ? <ChangeFailure inDialog error={error} /> : null}
          <Typography variant="body-sm" className="text-content-secondary [overflow-wrap:anywhere]">
            {t('agentNotes.dialog.note', { title: entry.note.title })}
          </Typography>

          {action === 'resolve' ? (
            <Field invalid={Boolean(shown(errors.kind))} controlId={`${formId}-kind-group`}>
              <Typography as="p" variant="label-md" id={`${formId}-kind`}>
                {t('agentNotes.dialog.kindLabel')}
              </Typography>
              <RadioGroup
                data-note-field="kind"
                aria-labelledby={`${formId}-kind`}
                aria-required
                // The group takes no Field wiring of its own: its error is linked here.
                aria-invalid={shown(errors.kind) ? true : undefined}
                aria-describedby={shown(errors.kind) ? `${formId}-kind-group-error` : undefined}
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
                {someEnded ? ` ${t('agentNotes.dialog.endedHint')}` : null}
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
                  {/* The current target stays listed (an ended one too) so the picker shows it. */}
                  {tasks
                    .filter((task) => eligible.includes(task) || task.id === currentTarget)
                    .map((task) => (
                      <SelectItem key={task.id} value={task.id} disabled={!eligible.includes(task)}>
                        {task.title}
                      </SelectItem>
                    ))}
                </SelectContent>
              </Select>
              {someEnded ? (
                <Field.Description>{t('agentNotes.dialog.endedHint')}</Field.Description>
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
        <DialogDismiss disabled={pending} onClick={onCancel}>
          {t('common.cancel')}
        </DialogDismiss>
        <Button type="submit" form={formId} disabled={pending}>
          {t(`agentNotes.dialog.${action}.submit`)}
        </Button>
      </DialogFooter>
    </>
  );
}
