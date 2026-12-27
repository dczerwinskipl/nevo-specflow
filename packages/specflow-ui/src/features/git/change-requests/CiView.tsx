import { InlineNote } from '@nevo/ui';
import { useTranslation } from 'react-i18next';
import { LoadingPresentation } from '../../../app/loading/LoadingPresentation';
import { TextAction } from '../../../shared/actions';
import { ChangeRequestSelect } from './ChangeRequestSelect';
import { CheckList } from './CheckList';
import { CiResult } from './CiResult';
import { HostNotice } from './HostNotice';
import { PullRequestsHeading } from './PullRequestsSection';
import { SkipHint } from './SkipHint';
import type { CiPageContent } from './useCiPage';

export interface CiViewProps {
  readonly content: CiPageContent;
  /** Commits with code the branch has and the remote does not: CI has not seen them. */
  readonly unpushedCode: number;
  readonly onSelect: (number: number) => void;
  readonly onRefresh: () => void;
  readonly refreshing: boolean;
  readonly onOpenRepository: () => void;
}

/** The CI/CD page: one pull request, its result and its checks. */
export function CiView({
  content,
  unpushedCode,
  onSelect,
  onRefresh,
  refreshing,
  onOpenRepository,
}: CiViewProps) {
  const { t } = useTranslation();
  const unread = (
    <InlineNote
      announce="status"
      actions={
        <TextAction className="ml-auto" disabled={refreshing} onClick={onRefresh}>
          {t('common.refresh')}
        </TextAction>
      }
    >
      {t('git.changeRequests.unread')}
    </InlineNote>
  );

  switch (content.kind) {
    case 'loading':
      return <LoadingPresentation shape="summary" label={t('common.loading')} fetching />;
    case 'unread':
      return <div className="max-w-content-narrow">{unread}</div>;
    case 'none':
      return <p className="text-body-md text-content-secondary">{t('git.changeRequests.none')}</p>;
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
      const { provider, selected, checks, readAt, failure, skipHint } = content;
      const stale = failure !== undefined;

      return (
        <div className="grid max-w-content-narrow min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
          <ChangeRequestSelect
            provider={provider}
            changeRequests={content.changeRequests}
            selected={selected}
            onSelect={onSelect}
          />
          {failure ? (
            <HostNotice
              failure={failure}
              provider={provider}
              readAt={readAt}
              onRefresh={onRefresh}
              refreshing={refreshing}
            />
          ) : content.unread ? (
            unread
          ) : null}
          <CiResult
            provider={provider}
            changeRequest={selected}
            checks={checks}
            integration={content.integration}
            stale={stale}
          />
          {selected.state === 'open' && unpushedCode > 0 ? (
            <InlineNote
              data-unpushed-code=""
              actions={
                <TextAction chevron="navigate" className="ml-auto" onClick={onOpenRepository}>
                  {t('specification.repositoryHeading')}
                </TextAction>
              }
            >
              {t('git.changeRequests.unpushed', { count: unpushedCode })}
            </InlineNote>
          ) : null}
          {skipHint ? <SkipHint hint={skipHint} /> : null}
          {checks ? (
            // Another pull request starts with its own rows closed.
            <CheckList key={selected.number} checks={checks} readAt={readAt} stale={stale} />
          ) : null}
        </div>
      );
    }
  }
}
