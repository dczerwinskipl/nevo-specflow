import { Button } from '@nevo/ui';
import { useTranslation } from 'react-i18next';
import { useMessage } from '../../../i18n/message';
import { LongDialog } from '../branch-update/BranchUpdateDialogs';
import { remoteRow, type RemoteState } from './remoteView';

/** Confirms the first push: it makes the branch visible to others. The commits are the content. */
export function FirstPushDialog({
  open,
  state,
  onCancel,
  onConfirm,
}: {
  readonly open: boolean;
  readonly state: RemoteState;
  readonly onCancel: () => void;
  readonly onConfirm: () => void;
}) {
  const { t } = useTranslation();
  const say = useMessage();
  const { host, name } = state.remote;
  const { code = 0, records = 0, commits = [] } = state.branch?.outgoing ?? {};
  const more = code + records - commits.length;
  const row = remoteRow(state);

  return (
    <LongDialog
      open={open}
      onOpenChange={(next) => (next ? undefined : onCancel())}
      title={t('git.remote.publishTitle', { host: host ?? name })}
      footer={
        <>
          <Button variant="secondary" onClick={onCancel}>
            {t('common.cancel')}
          </Button>
          <Button onClick={onConfirm}>{t('git.remote.push')}</Button>
        </>
      }
    >
      {commits.length > 0 ? (
        <ul className="grid gap-1.5" data-first-push-commits="">
          {commits.map((commit) => (
            <li key={commit.sha} className="min-w-0 [overflow-wrap:anywhere]">
              {commit.subject}
            </li>
          ))}
          {more > 0 ? (
            <li className="text-content-secondary">
              {t('git.remote.moreCommits', { count: more })}
            </li>
          ) : null}
        </ul>
      ) : row ? (
        // A reader who may not list commits, or a branch without any of its own.
        <p>{say(row.text)}</p>
      ) : null}
    </LongDialog>
  );
}
