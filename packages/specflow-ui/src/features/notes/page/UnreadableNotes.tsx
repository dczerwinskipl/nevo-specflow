import { useTranslation } from 'react-i18next';
import { Alert } from '@nevo/ui';
import type { AgentNoteListResponse } from '@nevo/specflow-contracts/notes';
import { CopyableIdentifier } from '../../../shared/clipboard/CopyableIdentifier';

type UnreadableFile = NonNullable<AgentNoteListResponse['unreadable']>[number];

/**
 * The note files that do not read back, above the list whatever its filter: each path in the
 * repository (to copy) and why. Their notes are in no list, and they hold the Specification's
 * completion, so the owner has to repair the files.
 */
export function UnreadableNotes({
  files,
  specEnded,
}: {
  readonly files: readonly UnreadableFile[];
  readonly specEnded: boolean;
}) {
  const { t } = useTranslation();
  // What the owner can do is said in their language; a parser's own words stay as they are.
  const reasonOf = ({ cause, reason }: UnreadableFile) =>
    cause
      ? t(`agentNotes.unreadable.cause.${cause.code}`, {
          count: cause.files?.length ?? 1,
          files: cause.files?.join(', ') ?? '',
        })
      : reason;
  const count = new Set(files.map((file) => file.noteId)).size;

  return (
    <Alert tone="attention" title={t('agentNotes.unreadable.title', { count })}>
      <div className="grid min-w-0 gap-2" data-unreadable-notes="">
        <p>{t(specEnded ? 'agentNotes.unreadable.helpEnded' : 'agentNotes.unreadable.help')}</p>
        <ul className="grid min-w-0 gap-2">
          {files.map((file) => (
            <li key={file.path} className="min-w-0">
              <CopyableIdentifier
                value={file.path}
                copyLabel={t('agentNotes.unreadable.copyPath')}
                copiedLabel={t('agentNotes.unreadable.pathCopied')}
                failedLabel={t('agentNotes.unreadable.copyFailed')}
              />
              <p className="text-body-sm [overflow-wrap:anywhere]">{reasonOf(file)}</p>
            </li>
          ))}
        </ul>
      </div>
    </Alert>
  );
}
