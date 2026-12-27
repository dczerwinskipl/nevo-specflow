import { useId, useState } from 'react';
import { InlineNote } from '@nevo/ui';
import type { HostingFailure, HostingProvider } from '@nevo/specflow-contracts/specs';
import { useTranslation } from 'react-i18next';
import { useMessage } from '../../../i18n/message';
import { DisclosureToggle, TextAction } from '../../../shared/actions';
import { useNow } from '../../../shared/operations/panel/relativeTime';
import { hostFailureNotice } from './hostFailure';

/** Why the host's data is missing or old: one line, with Refresh or what to sign in with. */
export function HostNotice({
  failure,
  provider,
  readAt,
  onRefresh,
  refreshing,
}: {
  readonly failure: HostingFailure;
  readonly provider: HostingProvider;
  readonly readAt: string | undefined;
  readonly onRefresh: () => void;
  readonly refreshing: boolean;
}) {
  const { t, i18n } = useTranslation();
  const say = useMessage();
  const now = useNow();
  const [open, setOpen] = useState(false);
  const code = useId();
  const { text, dataFrom, refresh, signIn } = hostFailureNotice(
    failure,
    provider,
    readAt,
    now,
    i18n.language,
  );

  return (
    <InlineNote
      // A sign-in to do is an instruction, not news about the data.
      {...(signIn ? { icon: null } : {})}
      announce="status"
      data-host-notice={failure.kind}
      actions={
        signIn ? (
          <DisclosureToggle
            expanded={open}
            aria-controls={code}
            // Taller than the line it stands in; the line keeps the height of the other notices.
            className="-my-0.5 ml-auto"
            onClick={() => setOpen(!open)}
          >
            {t(signIn.label)}
          </DisclosureToggle>
        ) : refresh ? (
          <TextAction className="ml-auto" disabled={refreshing} onClick={onRefresh}>
            {t('common.refresh')}
          </TextAction>
        ) : undefined
      }
      details={
        signIn ? (
          <p
            id={code}
            hidden={!open}
            className="font-mono text-content-primary [overflow-wrap:anywhere]"
          >
            {signIn.code}
          </p>
        ) : undefined
      }
    >
      {dataFrom ? `${say(text)} ${say(dataFrom)}` : say(text)}
    </InlineNote>
  );
}
