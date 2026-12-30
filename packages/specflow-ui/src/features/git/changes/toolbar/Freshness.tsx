import { useTranslation } from 'react-i18next';
import { TextAction } from '../../../../shared/actions';
import { historyDay, sameDay } from '../../../../shared/operations/panel/historyDay';

/** When a live source's list was read, and reading it again. */
export interface ChangesFreshness {
  /** ISO 8601. */
  readonly readAt: string;
  readonly refreshing: boolean;
  /** The last refresh did not answer: the list shown is still the one of `readAt`. */
  readonly failed: boolean;
  readonly onRefresh: () => void;
}

/**
 * "As of 22:14  Refresh": the uncommitted files change while they are read, so the list says when it
 * was read and changes only when the owner asks (changes-viewer.md, "Uncommitted files"). Before
 * today the time has its day.
 */
export function Freshness({ freshness }: { readonly freshness: ChangesFreshness }) {
  const { t, i18n } = useTranslation();
  const locale = i18n.resolvedLanguage ?? 'en';
  const at = new Date(freshness.readAt);
  const clock = new Intl.DateTimeFormat(locale, { timeStyle: 'short' }).format(at);
  const time = sameDay(at, new Date()) ? clock : `${historyDay(t, at, locale)}, ${clock}`;
  const text = freshness.failed
    ? t('git.changes.refreshFailed', { time })
    : t('git.changes.asOf', { time });

  return (
    <span className="flex min-w-0 items-center gap-2" data-changes-freshness="">
      <span role="status" className="min-w-0 truncate" title={text}>
        {text}
      </span>
      <TextAction
        className="shrink-0 text-body-sm"
        disabled={freshness.refreshing}
        onClick={freshness.onRefresh}
      >
        {t('git.changes.refresh')}
      </TextAction>
    </span>
  );
}
