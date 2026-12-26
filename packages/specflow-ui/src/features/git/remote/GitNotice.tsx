import type { ReactNode } from 'react';
import { Collapsible, InlineNote, type InlineNoteTone } from '@nevo/ui';
import { useTranslation } from 'react-i18next';
import { useMessage, type Message } from '../../../i18n/message';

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
  const { t } = useTranslation();
  const say = useMessage();

  return (
    <div className="grid min-w-0 gap-1" role="status" data-git-notice={tone}>
      <InlineNote tone={tone}>
        <span className="[overflow-wrap:anywhere]">{say(text)}</span>
        {action ? <> {action}</> : null}
      </InlineNote>
      {detail ? (
        <div className="min-w-0 pl-6">
          <Collapsible density="inline" className="text-body-sm text-content-secondary">
            <Collapsible.Trigger>{t('git.remote.details')}</Collapsible.Trigger>
            <Collapsible.Content>
              <p className="max-h-60 overflow-y-auto font-mono whitespace-pre-wrap [overflow-wrap:anywhere]">
                {detail}
              </p>
            </Collapsible.Content>
          </Collapsible>
        </div>
      ) : null}
    </div>
  );
}
