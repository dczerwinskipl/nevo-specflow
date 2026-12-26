import { useTranslation } from 'react-i18next';
import { useMessage, type Message } from '../../../i18n/message';
import { TextAction } from '../../../shared/actions';

/** The project's local integration branch, when it differs from the remote's. */
export function LocalIntegrationLine({
  text,
  pulling,
  onPull,
}: {
  readonly text: Message;
  readonly pulling: boolean;
  /** Absent: a pull cannot help, or the reader may not. */
  readonly onPull?: (() => void) | undefined;
}) {
  const { t } = useTranslation();
  const say = useMessage();

  return (
    <div
      className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-body-sm text-content-secondary"
      data-local-integration=""
    >
      <span className="min-w-0 [overflow-wrap:anywhere]">{say(text)}</span>
      {pulling ? (
        <span role="status">{t('git.remote.pulling')}</span>
      ) : onPull ? (
        <TextAction onClick={onPull}>{t('git.remote.pull')}</TextAction>
      ) : null}
    </div>
  );
}
