import { useTranslation } from 'react-i18next';
import { Alert, Button, InlineNote } from '@nevo/ui';
import { RefusalAlert } from './RefusalAlert';
import { isRevisionConflict } from './refusal';

/**
 * The refusal of a section edit (context, dependencies). A newer Task revision reads like the
 * Edit details conflict; the change is made again on the latest version (a section edit is one
 * click, so nothing needs copying).
 */
export function SectionEditError({
  taskId,
  error,
  onLoadLatest,
  entryName,
  inDialog = false,
}: {
  readonly taskId: string;
  readonly error: unknown;
  readonly onLoadLatest: () => void;
  readonly entryName?: (index: number) => string;
  /** Shown in the dialog of the edit, not in the section. */
  readonly inDialog?: boolean;
}) {
  const { t } = useTranslation();
  if (!isRevisionConflict(error)) {
    return <RefusalAlert error={error} entryName={entryName} inDialog={inDialog} />;
  }

  const Message = inDialog ? InlineNote : Alert;

  return (
    <Message
      role="alert"
      tone="danger"
      title={t('taskAuthoring.edit.conflictTitle', { id: taskId })}
      actions={
        <Button size="sm" variant="secondary" onClick={onLoadLatest}>
          {t('taskAuthoring.edit.loadLatest')}
        </Button>
      }
    >
      {t('taskAuthoring.edit.sectionConflictBody')}
    </Message>
  );
}
