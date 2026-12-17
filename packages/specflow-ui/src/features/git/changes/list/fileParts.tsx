import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import type { CommitChangeStatus } from '@nevo/specflow-contracts/documents';
import { cn } from '@nevo/ui';

/** The status tones of the file header (changes-viewer.md, "The list of file diffs"). */
const STATUS_TONE: Record<CommitChangeStatus, string> = {
  A: 'text-status-success',
  M: 'text-status-attention',
  D: 'text-status-danger',
  R: 'text-status-info',
  C: 'text-status-info',
  T: 'text-content-secondary',
};

/** The status letter's word ("Added", "Modified", …). */
export function statusName(t: TFunction, status: CommitChangeStatus): string {
  switch (status) {
    case 'A':
      return t('git.changes.statusAdded');
    case 'M':
      return t('git.changes.statusModified');
    case 'D':
      return t('git.changes.statusDeleted');
    case 'R':
      return t('git.changes.statusRenamed');
    case 'C':
      return t('git.changes.statusCopied');
    case 'T':
      return t('git.changes.statusTypeChanged');
  }
}

/** "11 lines added, 0 removed": the counts' accessible words. */
export function countsWords(t: TFunction, additions: number, deletions: number): string {
  return t('git.changes.linesCounts', { count: additions, removed: deletions });
}

/** The status letter in its fixed one-character column, its word as tooltip and name. */
export function StatusLetter({ status }: { readonly status: CommitChangeStatus }) {
  const { t } = useTranslation();
  const name = statusName(t, status);

  return (
    <span
      className={cn('w-[1ch] shrink-0 text-center font-mono font-medium', STATUS_TONE[status])}
      title={name}
      aria-label={name}
      role="img"
    >
      {status}
    </span>
  );
}

/** "+6 −3" in their tones, a zero side left out; the accessible words keep both. */
export function Counts({
  additions,
  deletions,
  className,
}: {
  readonly additions: number;
  readonly deletions: number;
  readonly className?: string;
}) {
  const { t } = useTranslation();

  return (
    <span
      className={cn(
        'inline-flex shrink-0 items-baseline gap-1.5 font-mono tabular-nums',
        className,
      )}
      role="img"
      aria-label={countsWords(t, additions, deletions)}
      data-changes-counts=""
    >
      {additions > 0 ? <span className="text-status-success">+{additions}</span> : null}
      {deletions > 0 ? <span className="text-status-danger">−{deletions}</span> : null}
    </span>
  );
}
