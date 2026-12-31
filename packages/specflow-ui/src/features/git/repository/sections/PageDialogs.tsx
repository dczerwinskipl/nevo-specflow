import { InlineNote } from '@nevo/ui';
import { useTranslation } from 'react-i18next';
import { useMessage } from '../../../../i18n/message';
import { useNow } from '../../../../shared/operations/panel/relativeTime';
import { BlockerLines } from '../../branch-update/BlockerLines';
import { BranchUpdatePreviewDialog } from '../../branch-update/BranchUpdateDialogs';
import { UpdateDialogs } from '../../branch-update/UpdateDialogs';
import { UpdateProgress } from '../../branch-update/UpdateProgress';
import { moment } from '../../change-requests/changeRequestView';
import { CreatePullRequest } from '../../change-requests/create/CreatePullRequest';
import { CommitPanel } from '../../commit/CommitPanel';
import { FirstPushDialog } from '../../remote/FirstPushDialog';
import type { BranchPageState } from '../page/branchPageState';
import type { RepositoryPageState } from '../page/useRepositoryPage';

/** `asked`: the section whose action the dialog is, when another page can ask for it. */
type OnCloseAutoFocus = (event: Event, asked?: string) => void;

/** What a first push and a new pull request ask, of every branch. */
export function BranchDialogs({
  page: { model, remote, reads, creation },
  onCloseAutoFocus,
}: {
  readonly page: BranchPageState;
  readonly onCloseAutoFocus: OnCloseAutoFocus;
}) {
  return (
    <>
      {remote ? (
        <FirstPushDialog
          open={remote.firstPush.isOpen}
          state={remote.state}
          onCancel={remote.firstPush.onCancel}
          onConfirm={remote.firstPush.onConfirm}
          onCloseAutoFocus={onCloseAutoFocus}
        />
      ) : null}
      <CreatePullRequest
        of={model.ref}
        creation={creation}
        uncommitted={
          reads.git && {
            paths: model.files.map(({ path }) => path),
            count: model.fileCount,
            complete: !reads.git.incompleteCause || reads.worktree !== undefined,
          }
        }
        onCloseAutoFocus={(event) => onCloseAutoFocus(event, 'pulls')}
      />
    </>
  );
}

/** What the actions of a Specification's page ask before they start. */
export function PageDialogs({
  page,
  title,
  onCloseAutoFocus,
}: {
  readonly page: RepositoryPageState;
  /** Of the Specification: the commit's prepared message names it. */
  readonly title: string;
  readonly onCloseAutoFocus: OnCloseAutoFocus;
}) {
  const { t, i18n } = useTranslation();
  const say = useMessage();
  const now = useNow();
  const { specId, remote, upstream, update } = page;
  const { fetch } = remote ?? {};
  const fetching = fetch?.isRunning
    ? t('git.remote.fetching', { remote: remote?.state.remote.name ?? '' })
    : undefined;
  const age =
    fetch?.at && !fetch.failure?.isSignIn
      ? ` ${t('git.page.dataFrom', { time: moment(fetch.at, now, i18n.language) })}`
      : '';
  const fetchNotice = fetch?.failure ? (
    <div role="status" data-fetch-notice="">
      <InlineNote>{`${say(fetch.failure.text)}${age}`}</InlineNote>
    </div>
  ) : undefined;
  const { comparison } = page.model;
  const willConflict =
    comparison?.conflicts.state === 'exact' ? page.model.willConflict.length : undefined;
  const mergeReading =
    fetching ?? (upstream.isReading ? t('git.branchUpdate.checking') : undefined);

  return (
    <>
      <CommitPanel
        specId={specId}
        open={page.isCommitting}
        onOpenChange={page.setCommitting}
        defaultMessage={(count) => t('git.commit.defaultMessage', { title, count })}
        onCloseAutoFocus={onCloseAutoFocus}
      />
      <BranchDialogs page={page} onCloseAutoFocus={onCloseAutoFocus} />
      {upstream.preview ? (
        <BranchUpdatePreviewDialog
          open={upstream.isOpen}
          title={t('git.remote.pullAndMergeTitle')}
          confirm={t('git.remote.pullAndMerge')}
          preview={upstream.preview}
          pending={upstream.isRunning}
          progress={<UpdateProgress stage={upstream.stage} integration={upstream.source} />}
          outdated={upstream.outdated}
          refreshing={mergeReading}
          notice={fetchNotice}
          blockers={
            <BlockerLines
              held={upstream.preview}
              actions={update.actions}
              plain={fetchNotice !== undefined && mergeReading === undefined}
            />
          }
          onCancel={upstream.onCancel}
          onConfirm={upstream.onConfirm}
          onRefresh={upstream.onRefresh}
          onCloseAutoFocus={onCloseAutoFocus}
        />
      ) : null}
      <UpdateDialogs
        update={update}
        willConflict={willConflict}
        fetching={fetching}
        fetchNotice={fetchNotice}
        onCloseAutoFocus={(event) => onCloseAutoFocus(event, 'incoming')}
      />
    </>
  );
}
