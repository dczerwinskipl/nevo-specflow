import { useId, useState } from 'react';
import { Button } from '@nevo/ui';
import { Trans, useTranslation } from 'react-i18next';
import { useMessage } from '../../../i18n/message';
import { DisclosureToggle } from '../../../shared/actions';
import { LongDialog } from '../branch-update/BranchUpdateDialogs';
import { CommitLines } from '../branch-update/StatusParts';
import { remoteRow, type RemoteState } from './remoteView';

/** Confirms the first push: it makes the branch visible to others. */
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
  const { code = 0, records = 0 } = state.branch?.outgoing ?? {};
  const count = code + records;
  const row = remoteRow(state);
  const textId = useId();

  return (
    <LongDialog
      open={open}
      onOpenChange={(next) => (next ? undefined : onCancel())}
      title={t('git.remote.publishTitle', { host: host ?? name })}
      describedBy={textId}
      footer={
        <>
          <Button variant="secondary" onClick={onCancel}>
            {t('common.cancel')}
          </Button>
          <Button onClick={onConfirm}>{t('git.remote.push')}</Button>
        </>
      }
    >
      <p id={textId} className="[overflow-wrap:anywhere]">
        {state.branch && count > 0 ? (
          <Trans
            i18nKey="git.remote.publishText"
            count={count}
            values={{ branch: state.branch.name, remote: name }}
            components={{ code: <span className="font-mono" /> }}
          />
        ) : row ? (
          // A branch without commits of its own: there is nothing to count.
          say(row.text)
        ) : null}
      </p>
      <OutgoingCommits commits={state.branch?.outgoing.commits ?? []} count={count} />
    </LongDialog>
  );
}

/** Which commits the push sends, closed at first. A reader who may not list them has no list. */
function OutgoingCommits({
  commits,
  count,
}: {
  readonly commits: NonNullable<NonNullable<RemoteState['branch']>['outgoing']['commits']>;
  readonly count: number;
}) {
  const { t } = useTranslation();
  const [listed, setListed] = useState(false);
  const more = count - commits.length;

  return commits.length === 0 ? null : (
    // The toggle's touch area reaches below it: with room for it the dialog does not seem cut off.
    <div className="grid gap-1.5 pointer-coarse:pb-2.5">
      <DisclosureToggle expanded={listed} onClick={() => setListed((open) => !open)}>
        {t('git.remote.showCommits')}
      </DisclosureToggle>
      {listed ? (
        <CommitLines commits={commits} data-first-push-commits="">
          {more > 0 ? <li>{t('git.remote.moreCommits', { count: more })}</li> : null}
        </CommitLines>
      ) : null}
    </div>
  );
}
