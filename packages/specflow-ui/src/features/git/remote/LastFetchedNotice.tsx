import { InlineNote, Typography } from '@nevo/ui';
import { useTranslation } from 'react-i18next';
import { useMessage, type Message } from '../../../i18n/message';
import { formatRelativeTime, useNow } from '../../../shared/operations/panel/relativeTime';

/** Where a fetch failed: why, and how old the state on the screen is. */
export function LastFetchedNotice({
  text,
  at,
  plain = false,
}: {
  readonly text: Message;
  /** The last fetch that succeeded; absent: none, or its age is not what matters. */
  readonly at?: string | undefined;
  /** Without an icon, under a status that has one. */
  readonly plain?: boolean;
}) {
  const { t, i18n } = useTranslation();
  const say = useMessage();
  const now = useNow();

  const line = `${say(text)}${
    at === undefined
      ? ''
      : ` ${t('git.remote.lastFetched', { time: formatRelativeTime(at, now, i18n.language) })}`
  }`;

  return (
    <div role="status" data-fetch-notice="">
      {plain ? (
        <Typography as="p" variant="body-sm" className="text-content-secondary">
          {line}
        </Typography>
      ) : (
        <InlineNote tone="info">{line}</InlineNote>
      )}
    </div>
  );
}
