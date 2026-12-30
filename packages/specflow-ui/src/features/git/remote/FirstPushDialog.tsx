import { useId, useState } from 'react';
import { Button, DescriptionList, DialogDismiss } from '@nevo/ui';
import { useTranslation } from 'react-i18next';
import { useMessage } from '../../../i18n/message';
import { DisclosureToggle } from '../../../shared/actions';
import { LongDialog } from '../branch-update/BranchUpdateDialogs';
import { CommitLines } from '../branch-update/CommitLines';
import { remoteRow, type RemoteState } from './remoteView';

/** Confirms the first push: it makes the branch visible to others. */
export function FirstPushDialog({
  open,
  state,
  onCancel,
  onConfirm,
  onCloseAutoFocus,
}: {
  readonly open: boolean;
  readonly state: RemoteState;
  readonly onCancel: () => void;
  readonly onConfirm: () => void;
  readonly onCloseAutoFocus: (event: Event) => void;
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
      title={t('git.remote.publishTitle')}
      describedBy={textId}
      onCloseAutoFocus={onCloseAutoFocus}
      footer={
        <>
          <DialogDismiss onClick={onCancel}>{t('common.cancel')}</DialogDismiss>
          <Button onClick={onConfirm}>{t('git.remote.publish')}</Button>
        </>
      }
    >
      <DescriptionList id={textId} layout="stacked">
        <DescriptionList.Item>
          <DescriptionList.Term>{t('git.remote.publishBranch')}</DescriptionList.Term>
          <DescriptionList.Detail className="text-body-md">
            {state.branch?.name}
          </DescriptionList.Detail>
        </DescriptionList.Item>
        <DescriptionList.Item>
          <DescriptionList.Term>{t('git.remote.publishRemote')}</DescriptionList.Term>
          <DescriptionList.Detail className="text-body-md">
            {host === undefined ? name : `${name} · ${host}`}
          </DescriptionList.Detail>
        </DescriptionList.Item>
      </DescriptionList>
      <div className="grid gap-1">
        <p className="text-body-md text-content-primary">
          {/* A branch without commits of its own: there is nothing to count. */}
          {count > 0 ? t('git.remote.publishCommits', { count }) : row ? say(row.text) : null}
        </p>
        <OutgoingCommits commits={state.branch?.outgoing.commits ?? []} count={count} />
      </div>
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
    <div className="grid gap-1.5">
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
