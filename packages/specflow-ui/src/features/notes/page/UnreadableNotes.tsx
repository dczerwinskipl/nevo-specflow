import { useTranslation } from 'react-i18next';
import { Alert, Collapsible } from '@nevo/ui';
import type { AgentNoteListResponse } from '@nevo/specflow-contracts/notes';
import { CopyableIdentifier } from '../../../shared/clipboard/CopyableIdentifier';

type UnreadableFile = NonNullable<AgentNoteListResponse['unreadable']>[number];

/** The files that are gone, each once: several changes can miss the same one. */
const missingFiles = (files: readonly UnreadableFile[]): number =>
  new Set(
    files.flatMap(({ noteId, cause }) =>
      cause?.code === 'note-missing' ? [noteId] : (cause?.files ?? []),
    ),
  ).size;

/**
 * The note files that do not read back, above the list whatever its filter: what they hold and what
 * the owner can do, with each path in the repository (to copy) and why it does not read under
 * Details. Their notes are in no list, and they hold the Specification's completion, so the owner
 * has to repair the files.
 */
export function UnreadableNotes({
  files,
  specEnded,
}: {
  readonly files: readonly UnreadableFile[];
  readonly specEnded: boolean;
}) {
  const { t } = useTranslation();
  // What is wrong is said in their language; a parser's own words stay as they are.
  const reasonOf = ({ cause, reason }: UnreadableFile) =>
    cause
      ? t(`agentNotes.unreadable.cause.${cause.code}`, {
          count: cause.files?.length ?? 1,
          files: cause.files?.join(', ') ?? '',
        })
      : reason;
  const count = new Set(files.map((file) => file.noteId)).size;
  const missing = missingFiles(files);

  return (
    <Alert tone="attention" title={t('agentNotes.unreadable.title', { count })}>
      <div className="grid min-w-0 gap-2" data-unreadable-notes="">
        <p>{t(specEnded ? 'agentNotes.unreadable.helpEnded' : 'agentNotes.unreadable.help')}</p>
        {missing > 0 ? (
          <p>{t('agentNotes.unreadable.advice.missing', { count: missing })}</p>
        ) : null}
        {files.some((file) => file.cause?.code === 'circle') ? (
          <p>{t('agentNotes.unreadable.advice.circle')}</p>
        ) : null}
        <Collapsible density="inline">
          <Collapsible.Trigger>{t('agentNotes.unreadable.details')}</Collapsible.Trigger>
          <Collapsible.Content>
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
          </Collapsible.Content>
        </Collapsible>
      </div>
    </Alert>
  );
}
