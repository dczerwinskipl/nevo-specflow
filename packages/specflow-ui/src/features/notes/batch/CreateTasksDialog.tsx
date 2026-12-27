import { useId, useState, type FormEvent } from 'react';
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
import type { AgentNoteEntry } from '@nevo/specflow-contracts/documents';
import { anotherAgentHelps, StartFailure } from '../../tasks/execution/decisions/StartFailure';
import { RunDecisionDialog } from '../../tasks/execution/decisions/RunDecisionDialog';
import {
  AgentChoiceNeededError,
  TasksStepGoneError,
  useCreateTasks,
  type TasksStep,
} from '../../tasks/execution/decisions/useCreateTasks';
import { WorkflowRefusalAlert } from '../../tasks/execution/WorkflowRefusalAlert';
import { focusInitial } from '../../tasks/execution/focusInitial';
import { tasksRequest } from './tasksRequest';

const GUIDANCE_MAX_LENGTH = 4_000;

/**
 * Create Tasks from notes: the Specification goes back to the step that drafts Tasks and its agent
 * starts with these notes. Said before it happens; the owner may add what the agent should know.
 * When only another agent can start, the choice of one follows, and the return is not repeated.
 */
export function CreateTasksDialog({
  specId,
  notes,
  leftOut = 0,
  step,
  onClose,
}: {
  readonly specId: string;
  /** The notes the Tasks are for; none: closed. */
  readonly notes: readonly AgentNoteEntry[];
  /** Ticked notes that wait for the owner's decision: no Task is asked for them here. */
  readonly leftOut?: number;
  /** As it was when the dialog opened: once the run is back there it is no longer a return. */
  readonly step: TasksStep | undefined;
  readonly onClose: () => void;
}) {
  const { t } = useTranslation();
  const formId = useId();
  const [guidance, setGuidance] = useState('');
  /** Only another agent can start: the owner chooses one. */
  const [choosing, setChoosing] = useState(false);
  const { create, locked, starting, reset } = useCreateTasks(specId);
  const open = notes.length > 0 && step !== undefined;
  const count = notes.length;
  const title = t('agentNotes.batch.createTasks.title', { count });
  const close = () => {
    if (!create.isPending) {
      setGuidance('');
      setChoosing(false);
      reset();
      onClose();
    }
  };

  const send = (agent?: { provider: string; model?: string; effort?: string }) => {
    if (step && !create.isPending) {
      create.mutate(
        { step: step.step, reason: tasksRequest(notes, guidance), ...(agent ? { agent } : {}) },
        {
          onSuccess: close,
          onError: (error) => {
            if (error instanceof AgentChoiceNeededError || anotherAgentHelps(error)) {
              setChoosing(true);
            }
          },
        },
      );
    }
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    send();
  };

  return (
    <>
      <Dialog open={open && !choosing} onOpenChange={(next) => (next ? undefined : close())}>
        <DialogContent closeLabel={t('common.close')} onOpenAutoFocus={focusInitial}>
          <DialogHeader>
            <DialogTitle data-initial-focus="" tabIndex={-1} className="outline-none">
              {title}
            </DialogTitle>
            <DialogDescription>
              {[
                t(
                  step?.here
                    ? 'agentNotes.batch.createTasks.descriptionHere'
                    : 'agentNotes.batch.createTasks.description',
                  { step: step?.title ?? '' },
                ),
                leftOut > 0 ? t('agentNotes.batch.leftOut', { count: leftOut }) : null,
              ]
                .filter(Boolean)
                .join(' ')}
            </DialogDescription>
          </DialogHeader>
          <DialogBody>
            <form id={formId} noValidate onSubmit={submit} className="grid gap-4">
              {create.error ? (
                create.error instanceof TasksStepGoneError ? (
                  <InlineNote role="alert" tone="attention">
                    {t('workflowExecution.refusal.stateChanged')}
                  </InlineNote>
                ) : starting ? (
                  <StartFailure inDialog error={create.error} specId={specId} />
                ) : (
                  <WorkflowRefusalAlert inDialog error={create.error} specId={specId} />
                )
              ) : null}
              <Field>
                <Field.Label>{t('agentNotes.batch.createTasks.guidance')}</Field.Label>
                <TextArea
                  rows={3}
                  value={guidance}
                  maxLength={GUIDANCE_MAX_LENGTH}
                  readOnly={locked}
                  onChange={(event) => setGuidance(event.target.value)}
                />
              </Field>
            </form>
          </DialogBody>
          <DialogFooter>
            <DialogDismiss disabled={create.isPending} onClick={close}>
              {t('common.cancel')}
            </DialogDismiss>
            <Button
              type="submit"
              form={formId}
              disabled={create.isPending}
              aria-busy={create.isPending}
            >
              {t('agentNotes.batch.createTasks.submit', { count })}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <RunDecisionDialog
        specId={specId}
        title={open && choosing ? title : undefined}
        pending={create.isPending}
        error={create.error instanceof AgentChoiceNeededError ? null : create.error}
        onStart={send}
        onClose={close}
      />
    </>
  );
}
