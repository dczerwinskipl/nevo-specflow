import type { ReactNode } from 'react';
import { InlineNote } from '@nevo/ui';
import { useTranslation } from 'react-i18next';
import { useMessage } from '../../../../i18n/message';
import { useNow } from '../../../../shared/operations/panel/relativeTime';
import { BlockerLines } from '../../branch-update/BlockerLines';
import { BranchUpdatePreviewDialog, ConfirmDialog } from '../../branch-update/BranchUpdateDialogs';
import { UpdateDialogs } from '../../branch-update/UpdateDialogs';
import { UpdateProgress } from '../../branch-update/UpdateProgress';
import { moment } from '../../change-requests/changeRequestView';
import { CreatePullRequest } from '../../change-requests/create/CreatePullRequest';
import { CommitPanel } from '../../commit/CommitPanel';
import { FirstPushDialog } from '../../remote/FirstPushDialog';
import type { BranchPageState } from '../page/branchPageState';
import type { NamedBranchPageState } from '../page/useNamedBranchPage';
import type { RepositoryPageState } from '../page/useRepositoryPage';
import { openerOf, type PageNavigation } from './navigation';

/** `asked`: the section whose action the dialog is, when another page can ask for it. */
type OnCloseAutoFocus = (event: Event, asked?: string) => void;

/** What a first push and a new pull request ask, of every branch. */
export function BranchDialogs({
  page: { model, remote, reads, creation },
  navigation,
  onCloseAutoFocus,
}: {
  readonly page: BranchPageState;
  readonly navigation: PageNavigation;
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
        onOpenList={openerOf(navigation)}
        onCloseAutoFocus={(event) => onCloseAutoFocus(event, 'pulls')}
      />
    </>
  );
}

/** The fetch before a merge: its text while it runs, and why it failed, with how old the data is. */
function useFetchText({ remote }: Pick<BranchPageState, 'remote'>): {
  readonly fetching: string | undefined;
  readonly fetchNotice: ReactNode;
} {
  const { t, i18n } = useTranslation();
  const say = useMessage();
  const now = useNow();
  const { fetch } = remote ?? {};
  const age =
    fetch?.at && !fetch.failure?.isSignIn
      ? ` ${t('git.page.dataFrom', { time: moment(fetch.at, now, i18n.language) })}`
      : '';

  return {
    fetching: fetch?.isRunning
      ? t('git.remote.fetching', { remote: remote?.state.remote.name ?? '' })
      : undefined,
    fetchNotice: fetch?.failure ? (
      <div role="status" data-fetch-notice="">
        <InlineNote>{`${say(fetch.failure.text)}${age}`}</InlineNote>
      </div>
    ) : undefined,
  };
}

/** In how many files a merge would stop, once Git found it out: 0 where it would not. */
function willConflictOf({
  comparison,
  willConflict,
}: BranchPageState['model']): number | undefined {
  switch (comparison?.conflicts.state) {
    case 'none':
      return 0;
    case 'exact':
      return willConflict.length;
    default:
      return undefined;
  }
}

/** What the actions on a branch by its name ask before they start. */
export function NamedBranchDialogs({
  page,
  navigation,
  onCloseAutoFocus,
}: {
  readonly page: NamedBranchPageState;
  readonly navigation: PageNavigation;
  readonly onCloseAutoFocus: OnCloseAutoFocus;
}) {
  const { t } = useTranslation();
  const { fetching, fetchNotice } = useFetchText(page);
  const { namedUpdate, closePull } = page;
  const { isRunning, dialog } = namedUpdate;
  const { asked } = closePull;
  const { preview } = dialog;
  const refreshing = fetching ?? (dialog.isReading ? t('git.branchUpdate.checking') : undefined);

  return (
    <>
      <BranchDialogs page={page} navigation={navigation} onCloseAutoFocus={onCloseAutoFocus} />
      {preview ? (
        <BranchUpdatePreviewDialog
          open={dialog.isOpen}
          preview={preview}
          willConflict={willConflictOf(page.model)}
          changesNothing
          pending={isRunning}
          outdated={dialog.outdated}
          refreshing={isRunning ? undefined : refreshing}
          notice={fetchNotice}
          blockers={
            <BlockerLines
              held={preview}
              actions={{ gitOperation: page.reads.git?.operation }}
              plain={fetchNotice !== undefined && refreshing === undefined}
            />
          }
          onCancel={dialog.onCancel}
          onConfirm={dialog.onConfirm}
          onRefresh={dialog.onRefresh}
          onCloseAutoFocus={(event) => onCloseAutoFocus(event, 'incoming')}
        />
      ) : null}
      <ConfirmDialog
        open={asked !== undefined}
        title={t('git.changeRequests.close.title', { reference: asked?.pull.reference ?? '' })}
        body={
          asked ? (
            <>
              <p>{t(`git.changeRequests.close.text.${asked.provider.id}`)}</p>
              {asked.localCommits > 0 ? (
                <InlineNote tone="info">
                  {t('git.changeRequests.close.localCommits', { count: asked.localCommits })}
                </InlineNote>
              ) : null}
            </>
          ) : null
        }
        confirm={t(
          closePull.isPending
            ? 'git.changeRequests.close.closing'
            : 'git.changeRequests.close.confirm',
        )}
        variant="primary"
        pending={closePull.isPending}
        onCancel={closePull.onCancel}
        onConfirm={closePull.onConfirm}
        onCloseAutoFocus={(event) => onCloseAutoFocus(event, 'pulls')}
      />
    </>
  );
}

/** What the actions of a Specification's page ask before they start. */
export function PageDialogs({
  page,
  title,
  navigation,
  onCloseAutoFocus,
}: {
  readonly page: RepositoryPageState;
  readonly navigation: PageNavigation;
  /** Of the Specification: the commit's prepared message names it. */
  readonly title: string;
  readonly onCloseAutoFocus: OnCloseAutoFocus;
}) {
  const { t } = useTranslation();
  const { specId, upstream, update } = page;
  const { fetching, fetchNotice } = useFetchText(page);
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
      <BranchDialogs page={page} navigation={navigation} onCloseAutoFocus={onCloseAutoFocus} />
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
        willConflict={willConflictOf(page.model)}
        fetching={fetching}
        fetchNotice={fetchNotice}
        onCloseAutoFocus={(event) => onCloseAutoFocus(event, 'incoming')}
      />
    </>
  );
}
