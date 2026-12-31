import { EmptyState, InlineNote } from '@nevo/ui';
import { useTranslation } from 'react-i18next';
import { LoadingPresentation } from '../../../app/loading/LoadingPresentation';
import { TextAction } from '../../../shared/actions';
import { useNow } from '../../../shared/operations/panel/relativeTime';
import { leftOutOf } from '../remote/leftOut';
import type { RemoteState } from '../remote/remoteView';
import { ChangeRequestSelect } from './ChangeRequestSelect';
import { moment } from './changeRequestView';
import { CheckList } from './CheckList';
import { CiResult } from './CiResult';
import { HostNotice } from './HostNotice';
import type { AskedMerge } from './merge/PullRequestMerge';
import type { PullRequestRead } from './merge/usePullRequestMerge';
import { PullRequestsHeading } from './PullRequestsHeading';
import { SkipHint } from './SkipHint';
import type { PullFacts } from '../repository/reads/usePullFacts';
import type { OutsideList } from './LeftOutList';
import type { CiPageContent } from './useCiPage';

export interface CiViewProps {
  readonly specId: string;
  readonly content: CiPageContent;
  /** What the branch here adds to what the host says of the chosen pull request. */
  readonly facts: PullFacts | undefined;
  readonly read: PullRequestRead;
  /** The branch against the remote: CI has not seen what the pull request leaves out. */
  readonly branch: RemoteState['branch'];
  readonly onSelect: (number: number) => void;
  readonly onRefresh: () => void;
  readonly refreshing: boolean;
  readonly onOpenRepository: () => void;
  readonly onOpenList: (list: OutsideList) => void;
  /** Update branch, where the Repository page has it. */
  readonly onUpdateBranch: () => void;
  /** Create a pull request, where the Repository page does it. */
  readonly onCreate: () => void;
  readonly asked?: AskedMerge | undefined;
}

/** The CI/CD page: one pull request, its result and its checks. */
export function CiView({
  specId,
  content,
  facts,
  read,
  branch,
  onSelect,
  onRefresh,
  refreshing,
  onOpenRepository,
  onOpenList,
  onUpdateBranch,
  onCreate,
  asked,
}: CiViewProps) {
  const { t, i18n } = useTranslation();
  const now = useNow();
  const unread = (readAt?: string) => (
    <InlineNote
      announce="status"
      actions={
        <TextAction className="ml-auto" disabled={refreshing} onClick={onRefresh}>
          {t('common.refresh')}
        </TextAction>
      }
    >
      {[
        t('git.changeRequests.unread'),
        ...(readAt === undefined
          ? []
          : [
              t('git.changeRequests.host.dataFrom', {
                time: moment(readAt, now, i18n.language),
              }),
            ]),
      ].join(' ')}
    </InlineNote>
  );

  switch (content.kind) {
    case 'loading':
      return <LoadingPresentation shape="summary" label={t('common.loading')} fetching />;
    case 'unread':
      return <div className="max-w-content-narrow">{unread()}</div>;
    case 'denied':
      return (
        <EmptyState
          variant="pane"
          icon="ban"
          title={t('specification.resourceAccessDeniedTitle')}
          description={t('specification.resourceAccessDeniedDescription')}
        />
      );
    case 'none':
      return (
        <p className="text-body-md text-content-secondary">
          {t(`git.changeRequests.none.${content.provider?.term ?? 'pull-request'}`)}
        </p>
      );
    case 'unreadable':
      return (
        <div className="grid max-w-content-narrow min-w-0 gap-2">
          <PullRequestsHeading provider={content.provider} />
          <HostNotice
            failure={content.failure}
            provider={content.provider}
            readAt={undefined}
            onRefresh={onRefresh}
            refreshing={refreshing}
          />
        </div>
      );
    case 'change-request': {
      const { provider, selected, readAt, failure, skipHint, integration } = content;
      const loading = content.checks === 'loading';
      const checks = content.checks === 'loading' ? undefined : content.checks;
      const stale = failure !== undefined || content.unread;
      const leftOut = leftOutOf(branch, selected);
      const unpushed =
        selected.state === 'open' && leftOut.code > 0
          ? t('git.changeRequests.unpushed', { count: leftOut.code })
          : undefined;
      // Beside "ready" it says what a merge now leaves out; else it is a line of its own.
      const withMerge = !stale && selected.merge?.state === 'ready';

      return (
        <div className="grid max-w-content-narrow min-w-0 grid-cols-[minmax(0,1fr)] gap-6">
          <ChangeRequestSelect
            provider={provider}
            changeRequests={content.changeRequests}
            selected={selected}
            integration={integration}
            onSelect={onSelect}
          />
          <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-3">
            {failure ? (
              <HostNotice
                failure={failure}
                provider={provider}
                readAt={readAt}
                onRefresh={onRefresh}
                refreshing={refreshing}
              />
            ) : content.unread ? (
              unread(readAt)
            ) : null}
            <CiResult
              specId={specId}
              provider={provider}
              changeRequest={selected}
              checks={checks}
              loading={loading}
              integration={integration}
              stale={stale}
              mergeNote={withMerge ? unpushed : undefined}
              read={read}
              can={content.can}
              staysOut={{
                isKnown: facts?.isReading === false && facts.leftOut !== 'unknown',
                leftOut: facts?.leftOut === 'unknown' ? undefined : facts?.leftOut,
                onOpenList,
              }}
              next={content.next}
              onUpdateBranch={onUpdateBranch}
              onCreate={onCreate}
              onOpenRepository={onOpenRepository}
              asked={asked}
            />
          </div>
          {unpushed && !withMerge ? (
            <InlineNote
              data-unpushed-code=""
              actions={
                <TextAction chevron="navigate" className="ml-auto" onClick={onOpenRepository}>
                  {t('specification.repositoryHeading')}
                </TextAction>
              }
            >
              {unpushed}
            </InlineNote>
          ) : null}
          {skipHint ? <SkipHint hint={skipHint} /> : null}
          {loading ? (
            <LoadingPresentation shape="summary" label={t('common.loading')} fetching />
          ) : checks ? (
            // Another pull request starts with its own rows closed.
            <CheckList key={selected.number} checks={checks} readAt={readAt} stale={stale} />
          ) : null}
        </div>
      );
    }
  }
}
