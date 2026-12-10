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
import type { AgentNoteEntry, AgentNoteResolutionKind } from '../page/noteEntries';
import type { NoteActionKind } from '../page/NoteDetails';

/** A Task the dialog may name: the Specification's Tasks with whether they are cancelled. */
export interface NoteDialogTask {
  readonly id: string;
  readonly title: string;
  readonly cancelled: boolean;
}

const resolutionKinds: readonly AgentNoteResolutionKind[] = [
  'implemented',
  'task-created',
  'task-updated',
  'already-addressed',
];

const SPECIFICATION = '-specification';

const needsTask = (kind: string) => kind === 'task-created' || kind === 'task-updated';

/**
 * The owner's note actions (#350 S2, MOCK): Resolve (how, the Task for task-created/updated, a
 * reason), Reject and Reopen (a reason), Change target (a target, an optional reason). What is
 * required is said in the labels before anything is sent; a missing field is named under it when
 * the owner submits. A choice that cannot be made says why where it is offered.
 */
export function NoteActionDialog({
  action,
  resolution,
  entry,
  tasks,
  showValidation = false,
  onOpenChange,
}: {
  readonly action: NoteActionKind | null;
  /** Mock: the kind Resolve starts with. */
  readonly resolution?: AgentNoteResolutionKind;
  readonly entry: AgentNoteEntry | undefined;
  readonly tasks: readonly NoteDialogTask[];
  /** Mock: open with the empty-submit errors shown (the validation story). */
  readonly showValidation?: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  const { t } = useTranslation();
  const open = action !== null && entry !== undefined;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent closeLabel={t('common.close')}>
        {open ? (
          <ActionBody
            key={`${action}-${entry.note.id}`}
            action={action}
            resolution={resolution}
            entry={entry}
            tasks={tasks}
            showValidation={showValidation}
            onDone={() => onOpenChange(false)}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

function ActionBody({
  action,
  resolution,
  entry,
  tasks,
  showValidation,
  onDone,
}: {
  readonly action: NoteActionKind;
  readonly resolution?: AgentNoteResolutionKind;
  readonly entry: AgentNoteEntry;
  readonly tasks: readonly NoteDialogTask[];
  readonly showValidation: boolean;
  readonly onDone: () => void;
}) {
  const { t } = useTranslation();
  const formId = useId();
  const reasonRef = useRef<HTMLTextAreaElement>(null);
  const [kind, setKind] = useState<string>(resolution ?? '');
  const [taskId, setTaskId] = useState('');
  const currentTarget = entry.state.target.taskId ?? SPECIFICATION;
  const [target, setTarget] = useState(currentTarget);
  const [reason, setReason] = useState('');
  const [submitted, setSubmitted] = useState(showValidation);
  const eligible = tasks.filter((task) => !task.cancelled);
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
  const submit = (event: FormEvent) => {
    event.preventDefault();
    setSubmitted(true);
    if (invalid) {
      if (errors.reason && !errors.kind && !errors.task && !errors.target) {
        reasonRef.current?.focus();
      }

      return;
    }

    // Mock: nothing is sent; the implementation calls the S1 change endpoint.
    onDone();
  };

  const shown = (message: string | undefined) => (submitted ? message : undefined);

  return (
    <>
      <DialogHeader>
        <DialogTitle>{t(`agentNotes.dialog.${action}.title`)}</DialogTitle>
        <DialogDescription>{t(`agentNotes.dialog.${action}.description`)}</DialogDescription>
      </DialogHeader>
      <DialogBody>
        <form id={formId} noValidate onSubmit={submit} className="grid gap-5">
          <Typography variant="body-sm" className="text-content-secondary [overflow-wrap:anywhere]">
            {t('agentNotes.dialog.note', { title: entry.note.title })}
          </Typography>

          {action === 'resolve' ? (
            <Field invalid={Boolean(shown(errors.kind))}>
              <Typography as="p" variant="label-md" id={`${formId}-kind`}>
                {t('agentNotes.dialog.kindLabel')}
              </Typography>
              <RadioGroup
                aria-labelledby={`${formId}-kind`}
                aria-required
                value={kind}
                onValueChange={setKind}
              >
                {resolutionKinds.map((value) => {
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
                <SelectTrigger>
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
              </Field.Description>
              {shown(errors.task) ? <Field.Error>{errors.task}</Field.Error> : null}
            </Field>
          ) : null}

          {action === 'retarget' ? (
            <Field invalid={Boolean(shown(errors.target))}>
              <Field.Label>{t('agentNotes.dialog.targetLabel')}</Field.Label>
              <Select value={target} onValueChange={setTarget}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={SPECIFICATION}>
                    {t('agentNotes.dialog.wholeSpecification')}
                  </SelectItem>
                  {eligible.map((task) => (
                    <SelectItem key={task.id} value={task.id}>
                      {task.title}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Field.Description>{t('agentNotes.dialog.retargetHint')}</Field.Description>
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
              ref={reasonRef}
              rows={3}
              value={reason}
              aria-required={reasonRequired || undefined}
              maxLength={4000}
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
        <Button variant="secondary" onClick={onDone}>
          {t('common.cancel')}
        </Button>
        <Button type="submit" form={formId}>
          {t(`agentNotes.dialog.${action}.submit`)}
        </Button>
      </DialogFooter>
    </>
  );
}
