import { Spinner } from '@nevo/ui';
import { useTranslation } from 'react-i18next';
import { TextAction } from '../../../shared/actions';
import { formatRelativeTime, useNow } from '../../../shared/operations/panel/relativeTime';
import type { ComparedWith } from '../branch-update/statusView';
import type { RemoteState } from './remoteView';

/** What Branch status compares with, how old that is, and Fetch beside it. */
export function ComparisonLine({
  state,
  source,
  busy,
  onFetch,
}: {
  readonly state: RemoteState;
  /** The branch the counts were read against; absent: there is none yet. */
  readonly source: ComparedWith | undefined;
  /** The fetch the user asked for, or the read after it. */
  readonly busy: 'fetching' | 'reading' | undefined;
  /** Absent: not offered here. */
  readonly onFetch?: (() => void) | undefined;
}) {
  const { t, i18n } = useTranslation();
  const now = useNow();
  const time = state.fetch?.at ? formatRelativeTime(state.fetch.at, now, i18n.language) : undefined;
  const text =
    source === undefined
      ? undefined
      : source.local
        ? t('git.branchUpdate.comparedLocalShort', { integration: source.name })
        : time === undefined
          ? t('git.remote.comparedOnly', { ref: source.name })
          : t('git.remote.compared', { ref: source.name, time });

  return (
    <div
      className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-body-sm text-content-secondary"
      data-remote-comparison=""
    >
      {text ? <span className="min-w-0 [overflow-wrap:anywhere]">{text}</span> : null}
      {busy ? (
        <span className="flex items-center gap-2" role="status">
          <Spinner size="sm" />
          {busy === 'fetching'
            ? t('git.remote.fetching', { remote: state.remote.name })
            : t('git.branchUpdate.checking')}
        </span>
      ) : onFetch ? (
        <TextAction onClick={onFetch}>{t('git.remote.fetch')}</TextAction>
      ) : null}
    </div>
  );
}
