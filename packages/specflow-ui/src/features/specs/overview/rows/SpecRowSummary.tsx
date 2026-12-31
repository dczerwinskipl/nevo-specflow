import { Icon, cn } from '@nevo/ui';
import { useTranslation } from 'react-i18next';
import { collectionWide } from '../../../../shared/operational-list';
import { ClosingLeft, ClosingSituation, SpecificationSituation } from '../../../tasks';
import type { CurrentSpecUnreadableReason, SpecRowModel } from '../presentation';
import { formatSpecDate } from './specDate';
import { productIcons } from '../../../../shared/product-icons';
import { unreadableCopy, type UnreadableCause } from '../../../../shared/unreadable/unreadable';

const checkoutCause = {
  'worktree-missing': 'worktreeMissing',
  'worktree-mismatch': 'worktreeMismatch',
  'worktree-unreadable': 'worktreeUnreadable',
  'manifest-missing': 'manifestMissing',
  'manifest-invalid': 'manifestInvalid',
} as const satisfies Partial<Record<CurrentSpecUnreadableReason, UnreadableCause>>;

/**
 * How a row says that it could not be read. Busy is transient (another writer, a recovery after a
 * stop): a quiet marker. A checkout to put right waits for a person: the tone of attention, in the words of the
 * page of the Specification. Only files that are there and cannot be read have the danger line.
 */
function unreadableLine(reason: CurrentSpecUnreadableReason) {
  switch (reason) {
    case 'busy':
      return {
        icon: 'clock',
        tone: 'text-content-secondary',
        title: 'specifications.unreadable.busyTitle',
        description: 'specifications.unreadable.reason.busy',
      } as const;
    case 'worktree-missing':
    case 'worktree-mismatch':
    case 'worktree-unreadable':
    case 'manifest-missing':
    case 'manifest-invalid':
      return {
        icon: 'triangle-alert',
        tone: 'text-status-attention',
        ...unreadableCopy(checkoutCause[reason]),
      } as const;
    default:
      return {
        icon: 'circle-alert',
        tone: 'text-status-danger',
        title: 'specifications.unreadable.title',
        description: `specifications.unreadable.reason.${reason}`,
      } as const;
  }
}

function Unreadable({ reason }: { readonly reason: CurrentSpecUnreadableReason }) {
  const { t } = useTranslation();
  const { icon, tone, title, description } = unreadableLine(reason);

  return (
    <span className="flex min-w-0 flex-col gap-1 [overflow-wrap:anywhere]" data-spec-reason>
      <span className={cn('font-medium', tone)} data-spec-unreadable={reason}>
        <Icon name={icon} size="sm" className="mr-1 inline-block align-text-bottom" />
        {t(title)}
      </span>
      <span className="text-content-secondary">{t(description)}</span>
    </span>
  );
}

export function SpecRowSummary({ item }: { readonly item: SpecRowModel }) {
  const { t, i18n } = useTranslation();
  if (item.collection === 'archive') {
    const { closedAt, closing } = item;
    // The rest of a Close completes without the folder of the worktree: it alone says what comes next.
    const unreadable = closing ? undefined : item.unreadable;
    const date =
      closedAt !== undefined && Number.isFinite(Date.parse(closedAt))
        ? formatSpecDate(closedAt, i18n.resolvedLanguage)
        : undefined;

    return (
      <>
        <span className={cn('flex flex-wrap gap-x-1', collectionWide.flexColumn)}>
          <span className={collectionWide.order2}>{t('specifications.closed')}</span>
          {date || !unreadable ? (
            <>
              <span aria-hidden="true" className={collectionWide.hidden}>
                ·
              </span>
              {date ? (
                <time dateTime={closedAt}>{date}</time>
              ) : (
                <span>{t('specifications.dateUnavailable')}</span>
              )}
            </>
          ) : null}
        </span>
        {closing ? <ClosingLeft closing={closing} /> : null}
        {unreadable ? (
          <div className="mt-4">
            <Unreadable reason={unreadable.reason} />
          </div>
        ) : null}
      </>
    );
  }

  const summary = item.summary;
  if (summary.kind === 'closing') {
    return (
      <span className="flex min-w-0 flex-col gap-1 [overflow-wrap:anywhere]" data-spec-reason>
        <ClosingSituation closing={summary.closing} />
      </span>
    );
  }

  if (summary.kind === 'workflow') {
    // The Overview's own components and words for where the workflow stands (`SpecificationNow`).
    return (
      <span className="flex min-w-0 flex-col gap-1 [overflow-wrap:anywhere]" data-spec-reason>
        <SpecificationSituation
          workflow={summary.workflow}
          {...(summary.attention ? { attention: summary.attention } : {})}
        />
      </span>
    );
  }

  if (summary.kind === 'unreadable') {
    return <Unreadable reason={summary.reason} />;
  }

  // Evidence that is not the workflow's (the demo's Sessions): its signal, then the step.
  const text =
    summary.kind === 'attention'
      ? summary.reason
        ? t(`specifications.summary.${summary.reason}`, {
            count: summary.reason === 'review' ? 1 : (summary.count ?? 1),
          })
        : summary.count !== undefined
          ? t('specifications.summary.attentionItems', { count: summary.count })
          : t('specifications.sections.requiresAttention')
      : summary.kind === 'sessions'
        ? t('specifications.summary.active', { count: summary.executionCount })
        : t('specifications.summary.unknown');

  return (
    <span className="flex min-w-0 flex-col gap-1 [overflow-wrap:anywhere]" data-spec-reason>
      <span
        className={
          summary.kind === 'attention'
            ? 'font-medium text-status-attention'
            : 'text-content-secondary'
        }
      >
        {summary.kind === 'attention' ? (
          <Icon
            name={
              summary.reason === 'blocked'
                ? 'triangle-alert'
                : summary.reason === 'review'
                  ? productIcons.review
                  : productIcons.session.item
            }
            size="sm"
            className="mr-1 inline-block align-text-bottom"
          />
        ) : null}
        {text}
      </span>
      {item.workflow ? (
        <SpecificationSituation workflow={item.workflow} />
      ) : item.qualifier ? (
        <span className="text-content-secondary">
          {t('specifications.summary.concurrent', { count: item.qualifier.executionCount })}
        </span>
      ) : null}
    </span>
  );
}
