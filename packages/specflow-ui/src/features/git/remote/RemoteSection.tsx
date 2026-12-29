import { Button, Icon, Spinner, cn } from '@nevo/ui';
import { useTranslation } from 'react-i18next';
import { useMessage } from '../../../i18n/message';
import type { AwaitedRead } from '../read-model';
import { GitNotice } from './GitNotice';
import type { RemoteNotice } from './outcomes';
import type { RemoteRow } from './remoteView';

/**
 * What waits between the branch and the remote, with its one action: Push or Pull. The heading is
 * the screen's (`To push`, `To pull`); a branch in sync is this line alone.
 */
export function RemoteSection({
  row,
  running,
  awaited,
  notice,
  onAction,
}: {
  readonly row: RemoteRow;
  /** The push or pull this screen sent, until it answers. */
  readonly running?: 'push' | 'pull' | undefined;
  /** `row` was read before the screen's last operation ended: its action waits for the next read. */
  readonly awaited?: AwaitedRead | undefined;
  readonly notice?: RemoteNotice | undefined;
  readonly onAction: (action: NonNullable<RemoteRow['action']>) => void;
}) {
  const { t } = useTranslation();
  const say = useMessage();
  if (row.kind === 'in-sync') {
    return (
      <div className="flex min-w-0 items-center gap-2">
        <Icon name="circle-check" size="md" className="shrink-0 text-status-success" />
        <span className="min-w-0 font-medium text-content-primary [overflow-wrap:anywhere]">
          {say(row.text)}
        </span>
      </div>
    );
  }

  const { action } = row;
  const isDone =
    awaited?.state === 'reading' && (awaited.after === 'push' || awaited.after === 'pull');
  // In the place of the button: what runs, then, after its own answer, the read that follows it.
  const busy =
    running === 'pull'
      ? t('git.remote.pulling')
      : running === 'push' || (row.pushing && !isDone)
        ? t('git.remote.pushing')
        : isDone
          ? t('git.branchUpdate.checking')
          : undefined;

  return (
    <div className="grid min-w-0 gap-2">
      {/* The button is taller than the line: it does not push the text away from the heading. */}
      <div
        className={cn(
          'flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-2',
          action && !busy && '-mt-1.5',
        )}
      >
        <span className="min-w-0 text-content-primary [overflow-wrap:anywhere]">
          {say(row.text)}
        </span>
        {busy ? (
          <span
            className="flex items-center gap-2 text-body-sm text-content-secondary"
            role="status"
          >
            <Spinner size="sm" />
            {busy}
          </span>
        ) : action ? (
          <Button
            variant="secondary"
            disabled={awaited !== undefined}
            onClick={() => onAction(action)}
          >
            {action === 'pull' ? t('git.remote.pull') : t('git.remote.push')}
          </Button>
        ) : null}
      </div>
      {row.reason && !busy ? (
        <p className="text-body-sm text-content-secondary [overflow-wrap:anywhere]">
          {say(row.reason)}
        </p>
      ) : null}
      {notice && !busy ? <GitNotice {...notice} /> : null}
    </div>
  );
}
