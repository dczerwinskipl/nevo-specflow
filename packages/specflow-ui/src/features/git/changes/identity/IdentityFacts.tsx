import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { CommitChanges } from '@nevo/specflow-contracts/documents';
import { Icon, Skeleton } from '@nevo/ui';
import { CopyableIdentifier } from '../../../../shared/clipboard/CopyableIdentifier';
import { productIcons } from '../../../../shared/product-icons';
import { Counts } from '../list/fileParts';
import type { ChangesSource, RangeChangesSource } from '../source';
import {
  shortSha,
  useChangesTitle,
  type ChangesIdentity,
  type RangeChangesIdentity,
} from './identity';

/**
 * The viewer's identity (changes-viewer.md, "Identity and toolbar"): the attempt
 * ("Implementation · attempt 2") or a branch commit's subject, the copyable short sha and `+14 −11` (the number of files is on the Jump to file pill), then the
 * work-in-progress words and the Task where the host does not name it. The attempt shows in every
 * host: a stacked layout's tab row names only the commit. A range names its direction, then
 * "base <base> → <ref> <head>" with both commits copyable (`RangeFacts`).
 */
export function IdentityFacts({
  source,
  identity,
  totals,
  loading = false,
  oneLine = false,
}: {
  readonly source: ChangesSource;
  readonly identity: ChangesIdentity;
  /** The totals; absent: the sha alone (a commit-level state). */
  readonly totals?: CommitChanges['totals'] | undefined;
  /** The manifest is on its way: the counts are a skeleton. */
  readonly loading?: boolean;
  /** A narrow viewer: the attempt's title on one line, the whole title in its tooltip. */
  readonly oneLine?: boolean;
}) {
  const { t } = useTranslation();
  const title = useChangesTitle(identity);
  const counts = (
    <>
      {loading ? <Skeleton className="h-3 w-20" /> : null}
      {totals && totals.files > 0 ? (
        // The number of files is the Jump to file pill's: only the totals here.
        <Counts additions={totals.additions} deletions={totals.deletions} />
      ) : null}
    </>
  );

  if (source.kind === 'range' && identity.kind === 'range') {
    return (
      <RangeFacts source={source} identity={identity} title={title}>
        {counts}
      </RangeFacts>
    );
  }

  const sha = source.kind === 'commit' ? source.sha : source.head;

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
      {counts}
      {identity.kind === 'attempt' && identity.workInProgress ? (
        <span className="inline-flex items-center gap-1 text-status-attention">
          <Icon name="triangle-alert" size="sm" aria-hidden="true" />
          {t('git.changes.workInProgress')}
        </span>
      ) : null}
      {identity.kind !== 'range' && identity.subject ? (
        <span className="min-w-0 [overflow-wrap:anywhere]">
          {t('git.changes.subject', { title: identity.subject })}
        </span>
      ) : null}
    </>
  );
}

/**
 * A range in a row of its own (a phone, a range-level state): the GitCompare mark and the title on
 * one line, then "base 3c1a2b4 → feature/x a1a1a1a" with both commits copyable, and the counts.
 */
function RangeFacts({
  source,
  identity,
  title,
  children,
}: {
  readonly source: RangeChangesSource;
  readonly identity: RangeChangesIdentity;
  readonly title: string;
  readonly children: ReactNode;
}) {
  const { t } = useTranslation();

  return (
    <span className="grid w-full min-w-0 gap-1" data-changes-range={identity.direction}>
      <span className="flex min-w-0 items-center gap-2">
        <productIcons.changes
          aria-hidden="true"
          className="block size-icon-sm shrink-0 text-content-secondary"
        />
        <span className="min-w-0 text-label-md text-content-primary [overflow-wrap:anywhere]">
          {title}
        </span>
      </span>
      <span className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5">
        <span title={t('git.changes.rangeBaseHint', { integration: identity.integration })}>
          {t('git.changes.rangeBase')}
        </span>
        <CopyableIdentifier
          className="shrink-0"
          value={source.base}
          displayValue={shortSha(source.base)}
          copyLabel={t('git.changes.copyBaseSha')}
          copiedLabel={t('git.changes.shaCopied')}
          failedLabel={t('git.changes.copyFailed')}
        />
        <span aria-hidden="true">→</span>
        <span className="min-w-0 [overflow-wrap:anywhere]">{identity.headRef}</span>
        <CopyableIdentifier
          className="shrink-0"
          value={source.head}
          displayValue={shortSha(source.head)}
          copyLabel={t('git.changes.copyHeadSha')}
          copiedLabel={t('git.changes.shaCopied')}
          failedLabel={t('git.changes.copyFailed')}
        />
        {children}
      </span>
    </span>
  );
}

/**
 * A range in the pane's toolbar: the GitCompare mark, the title, then "base 3c1a2b4 → feature/x"
 * muted, which truncates before the title. Its tooltip names both commits in full; ⋯ copies them.
 */
export function RangeToolbarIdentity({
  source,
  identity,
  title,
}: {
  readonly source: RangeChangesSource;
  readonly identity: RangeChangesIdentity;
  readonly title: string;
}) {
  const { t } = useTranslation();
  const hint = [
    t('git.changes.rangeBaseHint', { integration: identity.integration }),
    `${t('git.changes.rangeBase')}: ${source.base}`,
    `${identity.headRef}: ${source.head}`,
  ].join('\n');

  return (
    <>
      <productIcons.changes
        aria-hidden="true"
        className="block size-icon-sm shrink-0 text-content-secondary"
      />
      <span className="min-w-0 truncate text-label-md text-content-primary" title={title}>
        {title}
      </span>
      {/* Shrinks well ahead of the title (flex shrink is weighted by width): it gives way first. */}
      <span
        className="min-w-0 shrink-[100] truncate text-content-secondary"
        title={hint}
        data-changes-range={identity.direction}
      >
        {t('git.changes.rangeBase')} <span className="font-mono">{shortSha(source.base)}</span>
        {' → '}
        {identity.headRef}
      </span>
    </>
  );
}
