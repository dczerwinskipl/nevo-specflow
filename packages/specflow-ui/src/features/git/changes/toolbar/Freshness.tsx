import { Trans, useTranslation } from 'react-i18next';
import { Icon } from '@nevo/ui';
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

/** The words around the time go, and stay spoken, where the toolbar has room for the time alone. */
const AS_OF_WORDS = '@max-[140px]/changes-identity:sr-only';
const FAILED_WORDS = '@max-[232px]/changes-identity:sr-only';

/**
 * "As of 22:14  Refresh": the uncommitted files change while they are read, so the list says when it
 * was read and changes only when the owner asks (changes-viewer.md, "Uncommitted files"). The time
 * comes first and its day, before today, after it: what does not fit is cut from the end. In a
 * narrow toolbar (`changes-identity`, its container) the time stands alone, after a failed refresh
 * with the attention icon.
 */
export function Freshness({ freshness }: { readonly freshness: ChangesFreshness }) {
  const { t, i18n } = useTranslation();
  const locale = i18n.resolvedLanguage ?? 'en';
  const { failed } = freshness;
  const at = new Date(freshness.readAt);
  const clock = new Intl.DateTimeFormat(locale, { timeStyle: 'short' }).format(at);
  const time = sameDay(at, new Date()) ? clock : `${clock}, ${historyDay(t, at, locale)}`;
  const key = failed ? 'git.changes.refreshFailed' : 'git.changes.asOf';

  return (
    <span className="flex min-w-0 items-center gap-2" data-changes-freshness="">
      <span
        role="status"
        className="relative min-w-0 truncate"
        title={t(key, { time }).replace(/<\/?words>/g, '')}
      >
        {failed ? (
          <Icon
            name="triangle-alert"
            size="sm"
            aria-hidden="true"
            className="mr-1 hidden align-text-bottom text-status-attention @max-[232px]/changes-identity:inline-block"
          />
        ) : null}
        <Trans
          t={t}
          i18nKey={key}
          values={{ time }}
          components={{ words: <span className={failed ? FAILED_WORDS : AS_OF_WORDS} /> }}
        />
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
