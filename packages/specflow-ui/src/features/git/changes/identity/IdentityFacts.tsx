import { useTranslation } from 'react-i18next';
import type { CommitChanges } from '@nevo/specflow-contracts/documents';
import { Icon, Skeleton } from '@nevo/ui';
import { CopyableIdentifier } from '../../../../shared/clipboard/CopyableIdentifier';
import { Counts } from '../list/fileParts';
import { shortSha, type ChangesIdentity } from './identity';

/**
 * The viewer's identity (contract §4.1 with the owner's correction): the attempt
 * ("Implementation · attempt 2"), the copyable short sha, "5 files changed" and `+14 −11`, then the
 * work-in-progress words and the Task where the host does not name it. The attempt shows in every
 * host: a stacked layout's tab row names only the commit.
 */
export function IdentityFacts({
  sha,
  identity,
  totals,
  loading = false,
  oneLine = false,
}: {
  readonly sha: string;
  readonly identity: ChangesIdentity;
  /** The commit's totals; absent: the sha alone (a commit-level state). */
  readonly totals?: CommitChanges['totals'] | undefined;
  /** The manifest is on its way: the counts are a skeleton. */
  readonly loading?: boolean;
  /** A narrow viewer: the attempt's title on one line, the whole title in its tooltip. */
  readonly oneLine?: boolean;
}) {
  const { t } = useTranslation();
  const title = t('git.changes.attemptTitle', { step: identity.step, attempt: identity.attempt });

  return (
    <>
      {oneLine ? (
        <span className="w-full min-w-0 text-label-md text-content-primary">
          <span aria-hidden="true" title={title} className="block truncate">
            {title}
          </span>
          <span className="sr-only">{title}</span>
        </span>
      ) : (
        <span className="min-w-0 text-label-md text-content-primary [overflow-wrap:anywhere]">
          {title}
        </span>
      )}
      <CopyableIdentifier
        className="shrink-0"
        value={sha}
        displayValue={shortSha(sha)}
        copyLabel={t('git.changes.copySha')}
        copiedLabel={t('git.changes.shaCopied')}
        failedLabel={t('git.changes.copyFailed')}
      />
      {loading ? <Skeleton className="h-3 w-44" /> : null}
      {totals && totals.files > 0 ? (
        <span className="inline-flex items-baseline gap-2 whitespace-nowrap">
          {t('git.changes.filesChanged', { count: totals.files })}
          <Counts additions={totals.additions} deletions={totals.deletions} />
        </span>
      ) : null}
      {identity.workInProgress ? (
        <span className="inline-flex items-center gap-1 text-status-attention">
          <Icon name="triangle-alert" size="sm" aria-hidden="true" />
          {t('git.changes.workInProgress')}
        </span>
      ) : null}
      {identity.subject ? (
        <span className="min-w-0 [overflow-wrap:anywhere]">
          {t('git.changes.subject', { title: identity.subject })}
        </span>
      ) : null}
    </>
  );
}
