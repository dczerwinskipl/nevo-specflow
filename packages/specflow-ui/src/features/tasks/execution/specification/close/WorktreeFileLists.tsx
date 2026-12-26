import { Trans, useTranslation } from 'react-i18next';
import { Typography } from '@nevo/ui';
import type { WorktreeFiles } from '@nevo/specflow-contracts/specs';
import { formatFileSize } from '../../../../../shared/file-size/formatFileSize';
import { MONO } from '../CloseGroup';

/** A list of files that may have hundreds of rows: it scrolls in itself, so what follows stays near. */
export const LONG_LIST = '-mx-1 my-0 max-h-64 min-w-0 list-none overflow-y-auto px-1 py-0';

/** A measured size; a count that stopped at its limit reads "at least". */
export function FileSize({ bytes, partial }: { readonly bytes: number; readonly partial?: true }) {
  const { t, i18n } = useTranslation();
  const size = formatFileSize(bytes, i18n.resolvedLanguage);

  return (
    <span className="shrink-0 whitespace-nowrap text-body-sm text-content-muted">
      {partial ? t('workflowExecution.close.files.atLeast', { size }) : size}
    </span>
  );
}

function FileList({
  title,
  destination,
  entries,
  count,
}: {
  readonly title: string;
  readonly destination?: string;
  readonly entries: readonly {
    readonly path: string;
    readonly bytes?: number;
    readonly partial?: true;
  }[];
  readonly count: number;
}) {
  const { t } = useTranslation();
  const more = count - entries.length;
  if (count === 0) {
    return null;
  }

  return (
    <section className="grid min-w-0 gap-1" aria-label={title}>
      <Typography as="h3" variant="label-sm">
        {title}
      </Typography>
      {destination === undefined ? null : (
        <Typography as="p" variant="body-sm" className="text-content-secondary">
          <Trans
            i18nKey="workflowExecution.close.files.copyTo"
            values={{ path: destination }}
            components={{ code: <span className={MONO} /> }}
          />
        </Typography>
      )}
      {/* Focusable, so a list longer than its box scrolls from the keyboard. */}
      <ul className={LONG_LIST} tabIndex={0} aria-label={title}>
        {entries.map(({ path, bytes, partial }) => (
          <li
            key={path}
            className="flex min-w-0 items-start justify-between gap-3 py-0.5 text-body-sm"
          >
            <span className={MONO}>{path}</span>
            {bytes === undefined ? null : (
              <FileSize bytes={bytes} {...(partial ? { partial } : {})} />
            )}
          </li>
        ))}
        {more > 0 ? (
          <li className="py-0.5 text-body-sm text-content-muted">
            {t('workflowExecution.exit.more', { count: more })}
          </li>
        ) : null}
      </ul>
    </section>
  );
}

/** What happens to the files nobody has to decide about: build output is deleted, notes are copied. */
export function WorktreeFileLists({
  files,
  namesDestination,
}: {
  readonly files: WorktreeFiles;
  /** Where the notes are copied to, when the fact above does not say it. */
  readonly namesDestination: boolean;
}) {
  const { t } = useTranslation();

  return (
    <div className="grid min-w-0 gap-3">
      <FileList
        title={t('workflowExecution.close.worktree.removed')}
        entries={files.remove.entries.map((path) => ({ path }))}
        count={files.remove.count}
      />
      <FileList
        title={t('workflowExecution.close.worktree.copied')}
        {...(namesDestination ? { destination: files.copy.destination } : {})}
        entries={files.copy.entries}
        count={files.copy.count}
      />
    </div>
  );
}
