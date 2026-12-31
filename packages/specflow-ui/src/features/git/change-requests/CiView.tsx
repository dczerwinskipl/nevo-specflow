import type { ReactNode } from 'react';
import { EmptyState, InlineNote, cn } from '@nevo/ui';
import { useTranslation } from 'react-i18next';
import { useMessage } from '../../../i18n/message';
import { TextAction } from '../../../shared/actions';
import { useNow } from '../../../shared/operations/panel/relativeTime';
import { leftOutOf } from '../remote/leftOut';
import type { RemoteState } from '../remote/remoteView';
import type { PullFacts } from '../repository/reads/usePullFacts';
import { LINKS } from '../repository/sections/Section';
import { ChangeRequestSelect } from './ChangeRequestSelect';
import { moment } from './changeRequestView';
import { CheckList, type CheckChoice } from './CheckList';
import { CiLoading, COLUMNS, ChecksLoading } from './CiLoading';
import { CiSection, hasCiSection } from './CiSection';
import { ExternalLink } from './ExternalLink';
import { HostNotice } from './HostNotice';
import { PullRequestMerge, type AskedMerge, type MergeLinks } from './merge/PullRequestMerge';
import type { PullRequestRead } from './merge/usePullRequestMerge';
import { NextAfterMerge } from './NextAfterMerge';
import { NoPullRequest } from './NoPullRequest';
import { intoText } from './pageTexts';
import { PullRequestsHeading } from './PullRequestsHeading';
import { SkipHint } from './SkipHint';
import type { CiPageContent } from './useCiPage';

export interface CiViewProps {
  readonly specId: string;
  readonly content: CiPageContent;
  /** What the branch here adds to what the host says of the chosen one. */
  readonly facts: PullFacts | undefined;
  readonly read: PullRequestRead;
  /** The branch against the remote: CI has not seen what the pull request leaves out. */
  readonly branch: RemoteState['branch'];
  readonly onSelect: (number: number) => void;
  readonly onRefresh: () => void;
  readonly refreshing: boolean;
  readonly links: MergeLinks;
  /** Create a pull request, where the Branch page does it. */
  readonly onCreate: () => void;
  readonly checkChoice: CheckChoice;
  readonly asked?: AskedMerge | undefined;
}

/** The CI/CD page: one pull request, the result of its CI, whether it can be merged, its checks. */
export function CiView({
  specId,
  content,
  facts,
  read,
  branch,
  onSelect,
  onRefresh,
  refreshing,
  links,
  onCreate,
  checkChoice,
  asked,
}: CiViewProps) {
  const { t, i18n } = useTranslation();
  const say = useMessage();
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
      return <CiLoading />;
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
      return <NoPullRequest specId={specId} provider={content.provider} />;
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
      const { provider, selected, readAt, failure, skipHint, integration, checks, next } = content;
      const isOld = failure !== undefined || content.unread;
      if (!facts) {
        return <CiLoading />;
      }

      const notice: ReactNode = failure ? (
        <HostNotice
          failure={failure}
          provider={provider}
          readAt={readAt}
          onRefresh={onRefresh}
          refreshing={refreshing}
        />
      ) : content.unread ? (
        unread(readAt)
      ) : null;
      const hasCi = hasCiSection(selected, facts);

      return (
        <div className={COLUMNS.page} data-ci-page={selected.number}>
          <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-2 pb-4">
            <ChangeRequestSelect
              provider={provider}
              changeRequests={content.changeRequests}
              selected={selected}
              integration={integration}
              onSelect={onSelect}
            />
            <div className={cn(LINKS, 'gap-y-1 text-content-secondary pointer-coarse:gap-y-0')}>
              <span>{say(intoText(selected.base, provider))}</span>
              {facts.branch ? (
                <span className="min-w-0 [overflow-wrap:anywhere]">{facts.branch}</span>
              ) : null}
              <ExternalLink href={selected.url} className="pointer-coarse:text-body-md">
                {t(`git.changeRequests.openOn.${provider.id}`)}
              </ExternalLink>
            </div>
            {notice}
          </div>
          <div className={cn(hasCi ? COLUMNS.pair : 'grid min-w-0 grid-cols-[minmax(0,1fr)]')}>
            {hasCi ? (
              <CiSection
                provider={provider}
                changeRequest={selected}
                facts={facts}
                checks={checks}
                isOld={isOld}
              />
            ) : null}
            <PullRequestMerge
              key={selected.number}
              specId={specId}
              provider={provider}
              integration={integration}
              changeRequest={selected}
              read={read}
              can={content.can}
              stale={isOld}
              facts={facts}
              leftOut={leftOutOf(branch, selected)}
              links={links}
              asked={asked}
              {...(hasCi ? { className: COLUMNS.second } : {})}
              next={
                next && !isOld ? (
                  <NextAfterMerge
                    specId={specId}
                    provider={provider}
                    next={next}
                    onUpdateBranch={links.onUpdateBranch}
                    onCreate={onCreate}
                    onOpenRepository={links.onOpenBranch}
                  />
                ) : undefined
              }
            />
          </div>
          {skipHint ? <SkipHint hint={skipHint} /> : null}
          {facts.awaitedCi?.isOfCi ? null : checks === 'loading' ? (
            <ChecksLoading />
          ) : checks ? (
            // Another pull request starts with its own groups closed.
            <CheckList
              key={selected.number}
              checks={checks}
              read={{ readAt, isOld }}
              choice={checkChoice}
            />
          ) : null}
        </div>
      );
    }
  }
}
