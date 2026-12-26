import { useId, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Button,
  Dialog,
  DialogBody,
  DialogContent,
  DialogDismiss,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DescriptionList,
  Field,
  InlineNote,
  TextInput,
} from '@nevo/ui';
import { RefusalAlert } from './RefusalAlert';
import { isRevisionConflict } from './refusal';
import { useTaskCommands } from './useTaskAuthoring';

/** The editable details of a Task at one manifest revision. */
export interface TaskDetailsVersion {
  readonly revision: string;
  readonly title: string;
}

export interface EditTaskDetailsDialogProps {
  readonly specId: string;
  readonly taskId: string;
  readonly typeTitle: string;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  /** The details as last read. */
  readonly current: TaskDetailsVersion;
  /** Reads the Task again; resolves with the latest details. */
  readonly reload: () => Promise<TaskDetailsVersion | undefined>;
}

/**
 * Edit details: Title and Summary; the Task Type is read-only. A newer Task revision refuses the
 * save; the edits are kept and the person copies them or loads the latest version (the Documents
 * conflict pattern).
 */
export function EditTaskDetailsDialog(props: EditTaskDetailsDialogProps) {
  const { t } = useTranslation();

  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent closeLabel={t('common.close')}>
        {props.open ? <EditForm {...props} /> : null}
      </DialogContent>
    </Dialog>
  );
}

function EditForm({
  specId,
  taskId,
  typeTitle,
  onOpenChange,
  current,
  reload,
}: EditTaskDetailsDialogProps) {
  const { t } = useTranslation();
  const formId = useId();
  const { edit } = useTaskCommands(specId, taskId);
  // The version the edits are based on: the save names its revision.
  const [base, setBase] = useState(current);
  const [title, setTitle] = useState(current.title);
  const [copied, setCopied] = useState(false);
  const conflict = edit.isError && isRevisionConflict(edit.error);
  const titleInvalid = title.trim() === '';

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (titleInvalid || conflict || edit.isPending) {
      return;
    }

    edit.mutate(
      {
        expectedRevision: base.revision,
        title: title.trim(),
      },
      { onSuccess: () => onOpenChange(false) },
    );
  };

  const copyMine = () => {
    void navigator.clipboard?.writeText(title).then(() => setCopied(true));
  };

  const loadLatest = async () => {
    const latest = await reload();
    if (latest) {
      setBase(latest);
      setTitle(latest.title);
      setCopied(false);
      edit.reset();
    }
  };

  return (
    <>
      <DialogHeader>
        <DialogTitle>{t('taskAuthoring.edit.title', { id: taskId })}</DialogTitle>
      </DialogHeader>
      <DialogBody>
        <form id={formId} noValidate onSubmit={submit} className="grid gap-4">
          {conflict ? (
            <InlineNote
              role="alert"
              tone="danger"
              title={t('taskAuthoring.edit.conflictTitle', { id: taskId })}
              actions={
                <div className="mt-1 flex flex-wrap gap-2">
                  <Button size="sm" variant="secondary" onClick={copyMine}>
                    {t('taskAuthoring.edit.copyMine')}
                  </Button>
                  <Button size="sm" variant="secondary" onClick={() => void loadLatest()}>
                    {t('taskAuthoring.edit.loadLatest')}
                  </Button>
                </div>
              }
            >
              {t('taskAuthoring.edit.conflictBody')}
            </InlineNote>
          ) : edit.isError ? (
            <RefusalAlert inDialog error={edit.error} />
          ) : null}
          {copied ? (
            <InlineNote role="status" icon={null}>
              {t('taskAuthoring.edit.copied')}
            </InlineNote>
          ) : null}
          <Field invalid={titleInvalid}>
            <Field.Label>{t('taskAuthoring.newTask.titleLabel')}</Field.Label>
            <TextInput value={title} onChange={(event) => setTitle(event.target.value)} />
            {titleInvalid ? (
              <Field.Error>{t('taskAuthoring.newTask.titleRequired')}</Field.Error>
            ) : null}
          </Field>
          <div className="grid gap-1">
            <DescriptionList layout="inline">
              <DescriptionList.Item>
                <DescriptionList.Term>{t('taskAuthoring.edit.typeLabel')}</DescriptionList.Term>
                <DescriptionList.Detail>{typeTitle}</DescriptionList.Detail>
              </DescriptionList.Item>
            </DescriptionList>
            <InlineNote icon={null}>{t('taskAuthoring.edit.typeHint')}</InlineNote>
          </div>
        </form>
      </DialogBody>
      <DialogFooter>
        <DialogDismiss onClick={() => onOpenChange(false)}>{t('common.cancel')}</DialogDismiss>
        <Button type="submit" form={formId} disabled={conflict || titleInvalid || edit.isPending}>
          {t('taskAuthoring.edit.save')}
        </Button>
      </DialogFooter>
    </>
  );
}
