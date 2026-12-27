import type { ReactNode } from 'react';
import { InlineNote, type InlineNoteTone } from '@nevo/ui';
import { useTranslation } from 'react-i18next';
import { Details } from '../../../shared/actions';
import { useMessage, type Message } from '../../../i18n/message';

/** What Git printed, behind Details. */
export function GitDetails({ children }: { readonly children: string }) {
  const { t } = useTranslation();

  return (
    <Details label={t('git.remote.details')}>
      <p className="max-h-60 overflow-y-auto font-mono whitespace-pre-wrap [overflow-wrap:anywhere]">
        {children}
      </p>
    </Details>
  );
}

/** One line on what did not work, with its action; what Git printed waits behind Details. */
export function GitNotice({
  tone,
  text,
  detail,
  action,
  plain = false,
}: {
  readonly tone: InlineNoteTone;
  readonly text: Message | string;
  readonly detail?: string | undefined;
  readonly action?: ReactNode;
  /** Without an icon, under a status that has one. */
  readonly plain?: boolean;
}) {
  const say = useMessage();

  return (
    <InlineNote
      tone={tone}
      {...(plain ? { icon: null } : {})}
      announce="status"
      data-git-notice={tone}
      actions={action}
      details={detail ? <GitDetails>{detail}</GitDetails> : undefined}
    >
      {say(text)}
    </InlineNote>
  );
}
