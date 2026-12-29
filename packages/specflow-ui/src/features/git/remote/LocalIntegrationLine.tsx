import { useTranslation } from 'react-i18next';
import { useMessage, type Message } from '../../../i18n/message';
import { TextAction } from '../../../shared/actions';
import type { AwaitedRead } from '../read-model';

/** The project's local integration branch, when it differs from the remote's. */
export function LocalIntegrationLine({
  text,
  pulling,
  awaited,
  onPull,
}: {
  readonly text: Message;
  readonly pulling: boolean;
  /** `text` was read before the screen's last operation ended: the pull waits for the next read. */
  readonly awaited: AwaitedRead | undefined;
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
      ) : awaited?.state === 'reading' && awaited.after === 'pull-integration' ? (
        <span role="status">{t('git.branchUpdate.checking')}</span>
      ) : onPull ? (
        <TextAction disabled={awaited !== undefined} onClick={onPull}>
          {t('git.remote.pull')}
        </TextAction>
      ) : null}
    </div>
  );
}
