import { useId } from 'react';
import { Icon, Skeleton, Spinner } from '@nevo/ui';
import type { ChangeRequest } from '@nevo/specflow-contracts/specs';
import { useTranslation } from 'react-i18next';
import { useMessage } from '../../../../i18n/message';
import { TextAction } from '../../../../shared/actions';
import { useNow } from '../../../../shared/operations/panel/relativeTime';
import { HostNotice } from '../../change-requests/HostNotice';
import { ChangeRequestIcon, HeadlineIcon } from '../../change-requests/stateIcons';
import { currentPullOf, openPullOf, type PullRequestList } from '../model/model';
import { pullSummary, type PullSummary } from '../model/pulls';
import type { BranchPageState } from '../page/useRepositoryPage';
import { entryOf, type PageNavigation } from './navigation';
import { Row } from './Row';
import { Note, Section, headingClassName } from './Section';

interface Props {
  readonly page: BranchPageState;
  readonly navigation: PageNavigation;
}

function SummaryIcon({
  icon,
  pull,
}: {
  readonly icon: PullSummary['icon'];
  readonly pull: ChangeRequest;
}) {
  switch (icon) {
    case 'reading':
      return <Spinner size="sm" />;
    case 'ready':
      return <Icon name="circle-check" size="sm" className="text-status-success" />;
    case 'passed':
      return <Icon name="check" size="sm" className="text-content-muted" />;
    case 'attention':
      return <Icon name="triangle-alert" size="sm" className="text-status-attention" />;
    case 'info':
      return <Icon name="info" size="sm" className="text-content-muted" />;
    default:
      return icon === 'headline' && pull.headline ? (
        <HeadlineIcon headline={pull.headline} />
      ) : (
        <ChangeRequestIcon changeRequest={pull} size="sm" />
      );
  }
}

/** How it stands, in at most two lines: the icon belongs to the first, more important one. */
function Summary({
  page: { model, after },
  pull,
  list,
}: Pick<Props, 'page'> & { readonly pull: ChangeRequest; readonly list: PullRequestList }) {
  const { i18n } = useTranslation();
  const say = useMessage();
  const now = useNow();
  const summary = pullSummary(model, pull, {
    list,
    now,
    locale: i18n.language,
    pushed: after.pushed,
  });

  return summary ? (
    <div
      className="flex min-w-0 items-start gap-2 text-body-sm pointer-coarse:text-body-md"
      data-pull-summary={summary.icon}
    >
      <span className="flex h-[1lh] shrink-0 items-center">
        <SummaryIcon icon={summary.icon} pull={pull} />
      </span>
      <span
        className="grid min-w-0"
        {...(summary.icon === 'reading' ? { role: 'status' as const } : {})}
      >
        <span className="text-content-primary">{say(summary.first)}</span>
        {summary.second ? (
          <span className="text-content-secondary">{say(summary.second)}</span>
        ) : null}
      </span>
    </div>
  ) : null;
}

/** What could not be read of the pull requests, or what the host says instead of an answer. */
function Unread({
  page: { arePullsUnread, isReading, readAgain },
  list,
}: Pick<Props, 'page'> & { readonly list: PullRequestList | undefined }) {
  const { t } = useTranslation();
  if (arePullsUnread) {
    return (
      <div
        className="flex flex-wrap items-center gap-x-2 text-body-sm pointer-coarse:text-body-md"
        role="alert"
      >
        <Note>{t('git.page.pullsUnread')}</Note>
        {isReading ? null : <TextAction onClick={readAgain}>{t('common.refresh')}</TextAction>}
      </div>
    );
  }

  return list?.failure ? (
    <HostNotice
      failure={list.failure}
      provider={list.provider}
      readAt={list.readAt}
      onRefresh={readAgain}
      refreshing={isReading}
    />
  ) : null;
}

/** The open one leads the page: its number and title are one target, to what it changes. */
function OpenPull({
  page,
  navigation,
  list,
  pull,
}: Props & { readonly list: PullRequestList; readonly pull: ChangeRequest }) {
  const { t } = useTranslation();
  const headingId = useId();

  return (
    <section
      className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-1 border-t border-divider-section py-3 pointer-coarse:pb-4"
      aria-labelledby={headingId}
      data-repository-section="pulls"
    >
      <h2 id={headingId}>
        <Row
          {...entryOf(navigation, { show: 'pull', item: String(pull.number) })}
          data-pull-request={pull.number}
        >
          <span className="grid min-w-0 flex-1 gap-0.5 font-normal">
            <span className={headingClassName}>
              {t(`git.changeRequests.one.${list.provider.term}`)} {pull.reference}
            </span>{' '}
            <span className="line-clamp-2 wrap-anywhere" title={pull.title}>
              {pull.title}
            </span>
          </span>
        </Row>
      </h2>
      <Unread page={page} list={list} />
      <Summary page={page} pull={pull} list={list} />
      {/* A link that leaves the page, so with a chevron and blue. */}
      <div className="ml-5.5 flex min-h-7 items-center text-body-sm pointer-coarse:-mb-2 pointer-coarse:min-h-11 pointer-coarse:text-body-md">
        <TextAction chevron="navigate" onClick={() => page.links.onOpenPullRequest(pull.number)}>
          {t('git.page.action.ci')}
        </TextAction>
      </div>
    </section>
  );
}

/** The pull request of the branch: the open one, or how the last one ended and creating a new one. */
export function PullRequest({ page, navigation }: Props) {
  const { t } = useTranslation();
  const { model, reads, actions, run, unread, arePullsUnread } = page;
  if (unread.has('pulls')) {
    return <PullLoading />;
  }

  const list = reads.requests?.status === 'available' ? reads.requests : undefined;
  const open = openPullOf(model);
  if (list && open) {
    return <OpenPull page={page} navigation={navigation} list={list} pull={open} />;
  }

  const { create } = actions.states;
  const last = currentPullOf(model);
  const failure = list?.failure;
  // The host has never said whether there are any, or somebody has to sign in: that is worth a line.
  const hasNews =
    failure !== undefined &&
    (list?.readAt === undefined || failure.kind === 'no-credentials' || failure.kind === 'auth');
  if (!last && !create && !hasNews && !arePullsUnread) {
    return null;
  }

  const isReasonSaid = create?.kind === 'held' && create.reason !== undefined;
  const { total } = model.unpushed;

  return (
    <Section
      marker="pulls"
      title={t(`git.changeRequests.one.${list?.provider.term ?? 'pull-request'}`)}
      action={
        create && {
          label: t('git.page.action.create'),
          state: create,
          onPress: run.create,
          marker: 'data-create-pull-request',
        }
      }
      lead={
        <>
          <Unread page={page} list={list} />
          {!last && create && !isReasonSaid ? (
            <Note>
              {total > 0
                ? t('git.page.pulls.createPushes', {
                    commits: t('git.page.commits', { count: total }),
                  })
                : t('git.page.pulls.none')}
            </Note>
          ) : null}
        </>
      }
    >
      {last && list ? (
        <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-2 pb-1">
          <Row
            {...entryOf(navigation, { show: 'pull', item: String(last.number) })}
            data-pull-request={last.number}
          >
            <PullName pull={last} />
          </Row>
          <Summary page={page} pull={last} list={list} />
        </div>
      ) : null}
    </Section>
  );
}

/** "#80 Calendar with a day view", under a heading that does not name it. */
export const PullName = ({ pull: { reference, title } }: { readonly pull: ChangeRequest }) => (
  <span className="line-clamp-2 min-w-0 flex-1 wrap-anywhere" title={title}>
    <span className="text-content-secondary">{reference}</span> {title}
  </span>
);

/** They are read after Git: their place is kept, so that nothing under it jumps. */
function PullLoading() {
  const { t } = useTranslation();

  return (
    <div
      className="grid gap-3 border-t border-divider-section py-4"
      data-repository-section="pulls"
      role="status"
      aria-label={t('git.page.loading')}
    >
      {['h-5 w-40', 'h-4 w-72', 'h-4 w-56', 'h-4 w-24'].map((shape) => (
        <Skeleton key={shape} className={`max-w-full ${shape}`} />
      ))}
    </div>
  );
}
