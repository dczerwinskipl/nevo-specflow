import { useTranslation } from 'react-i18next';
import { Link } from '@tanstack/react-router';

/** The attempt ended (finished, interrupted or taken over) before the owner answered the agent's change of its Task: where it is now. */
export function TaskChangeClosed({
  specId,
  collection,
  noteId,
}: {
  readonly specId: string;
  readonly collection: 'current' | 'archive';
  /** The note left in its place, when the attempt finished. */
  readonly noteId: string | undefined;
}) {
  const { t } = useTranslation();

  return (
    <p
      className="px-4 pb-3 first:pt-3 text-body-sm text-content-secondary"
      data-task-change-closed=""
    >
      {t('workflowExecution.taskChange.closed')}{' '}
      {noteId === undefined ? null : (
        <Link
          to="/specs/$specId/notes/$noteId"
          params={{ specId, noteId }}
          search={{ collection }}
          className="font-medium text-content-link underline-offset-2 hover:underline"
        >
          {t('workflowExecution.taskChange.openNote')}
        </Link>
      )}
    </p>
  );
}
