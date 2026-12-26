import { InlineNote } from '@nevo/ui';
import { useTranslation } from 'react-i18next';
import { useMessage, type Message } from '../../../i18n/message';
import { formatRelativeTime, useNow } from '../../../shared/operations/panel/relativeTime';

/** In a dialog whose own fetch failed: why, and how old the state it shows is. */
export function LastFetchedNotice({
  text,
  at,
}: {
  readonly text: Message;
  /** The last fetch that succeeded; absent: none, or its age is not what matters. */
  readonly at?: string | undefined;
}) {
  const { t, i18n } = useTranslation();
  const say = useMessage();
  const now = useNow();

  return (
    <div role="status" data-fetch-notice="">
      <InlineNote tone="info">
        {say(text)}
        {at === undefined
          ? null
          : ` ${t('git.remote.lastFetched', { time: formatRelativeTime(at, now, i18n.language) })}`}
      </InlineNote>
    </div>
  );
}
