import type { ReactNode } from 'react';
import { Collapsible, InlineNote, type InlineNoteTone } from '@nevo/ui';
import { useTranslation } from 'react-i18next';
import { useMessage, type Message } from '../../../i18n/message';

/** What Git printed, behind Details. */
export function GitDetails({ children }: { readonly children: string }) {
  const { t } = useTranslation();

  return (
    <div className="min-w-0 pl-6">
      <Collapsible density="inline" className="text-body-sm text-content-secondary">
        {/* Above the touch area of the action in the line over it, which reaches this far down. */}
        <Collapsible.Trigger className="relative pointer-coarse:py-2">
          {t('git.remote.details')}
        </Collapsible.Trigger>
        <Collapsible.Content>
          <p className="max-h-60 overflow-y-auto font-mono whitespace-pre-wrap [overflow-wrap:anywhere]">
            {children}
          </p>
        </Collapsible.Content>
      </Collapsible>
    </div>
  );
}

/** The line without an icon, under a status that has one; what Git printed waits behind Details. */
export function PlainGitNotice({
  text,
  detail,
}: {
  readonly text: Message | string;
  readonly detail?: string | undefined;
}) {
  const say = useMessage();

  return (
    <div className="grid min-w-0 gap-1 text-body-sm text-content-secondary" role="status">
      <p className="[overflow-wrap:anywhere]">{say(text)}</p>
      {detail ? <GitDetails>{detail}</GitDetails> : null}
    </div>
  );
}

/** One line on what did not work, with its action; what Git printed waits behind Details. */
export function GitNotice({
  tone,
  text,
  detail,
  action,
}: {
  readonly tone: InlineNoteTone;
  readonly text: Message | string;
  readonly detail?: string | undefined;
  readonly action?: ReactNode;
}) {
  const say = useMessage();

  return (
    <div className="grid min-w-0 gap-1" role="status" data-git-notice={tone}>
      <InlineNote tone={tone}>
        <span className="[overflow-wrap:anywhere]">{say(text)}</span>
        {action ? <> {action}</> : null}
      </InlineNote>
      {detail ? <GitDetails>{detail}</GitDetails> : null}
    </div>
  );
}
