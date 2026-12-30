import type { ReactNode } from 'react';
import { Icon, Spinner } from '@nevo/ui';
import type { ChangeRequest } from '@nevo/specflow-contracts/specs';
import { useTranslation } from 'react-i18next';
import { useMessage } from '../../../../i18n/message';
import { TextAction } from '../../../../shared/actions';
import { useNow } from '../../../../shared/operations/panel/relativeTime';
import { endedText, titleOf } from '../../change-requests/changeRequestView';
import { HostNotice } from '../../change-requests/HostNotice';
import { ChangeRequestIcon, HeadlineIcon } from '../../change-requests/stateIcons';
import { openPullOf } from '../model/model';
import { pullFacts, type HostState, type LeftOut, type PullFacts } from '../model/pulls';
import type { RepositoryPageState } from '../page/useRepositoryPage';
import { entryOf, type PageNavigation } from './navigation';
import { Row } from './Row';
import { Note, Section } from './Section';

const Fact = ({
  icon,
  name,
  children,
}: {
  readonly icon: ReactNode;
  readonly name: string;
  readonly children: ReactNode;
}) => (
  <div
    className="flex min-w-0 items-start gap-2 text-body-sm text-content-primary pointer-coarse:text-body-md"
    data-pull-fact={name}
  >
    <span className="flex h-[1lh] shrink-0 items-center">{icon}</span>
    <span className="min-w-0">{children}</span>
  </div>
);

/** What a merge on the host would leave out; with a mouse it leads to those commits and files. */
function LeftOutFact({
  leftOut: { lead, parts, isOnlyRecords },
  navigation,
}: {
  readonly leftOut: LeftOut;
  readonly navigation: PageNavigation;
}) {
  const { t } = useTranslation();
  const say = useMessage();

  return (
    <Fact icon={<Icon name="info" size="sm" className="text-content-muted" />} name="left-out">
      {say(lead)}{' '}
      {parts.map(({ text, show }, index) => (
        <span key={text.key}>
          {index > 0 ? ` ${t('git.page.pulls.and')} ` : null}
          {/* On touch only text: they are in the sections above, and two links would overlap. */}
          <span className="hidden pointer-coarse:inline">{say(text)}</span>
          {show && navigation.canOpen(show) ? (
            <TextAction className="pointer-coarse:hidden" onClick={() => navigation.onShow(show)}>
              {say(text)}
            </TextAction>
          ) : (
            <span className="pointer-coarse:hidden">{say(text)}</span>
          )}
        </span>
      ))}
      {isOnlyRecords ? ` ${t('git.page.pulls.onlyRecords')}` : null}.
    </Fact>
  );
}

/** What the host says of the version it has. Green only when that version is everything there is. */
function StateFact({ state, pull }: { readonly state: HostState; readonly pull: ChangeRequest }) {
  const say = useMessage();
  const iconOf = () => {
    switch (state.kind) {
      case 'reading':
        return <Spinner size="sm" />;
      case 'ready':
        return <Icon name="circle-check" size="sm" className="text-status-success" />;
      case 'ready-there':
        return <Icon name="check" size="sm" className="text-content-muted" />;
      case 'conflict':
        return <Icon name="triangle-alert" size="sm" className="text-status-attention" />;
      case 'headline':
        // The host's green is about its own version alone, and the page says more than that.
        return pull.headline === 'ci-passed' ? (
          <Icon name="check" size="sm" className="text-content-muted" />
        ) : pull.headline ? (
          <HeadlineIcon headline={pull.headline} />
        ) : (
          <ChangeRequestIcon changeRequest={pull} size="sm" />
        );
      default:
        return <Icon name="info" size="sm" className="text-content-muted" />;
    }
  };

  return (
    <Fact icon={iconOf()} name="state">
      <span {...(state.kind === 'reading' ? { role: 'status' } : {})}>{say(state.text)}</span>
    </Fact>
  );
}

/** The facts of the newest one, and the way to its checks. */
function Facts({
  facts: { isBlocked, state, leftOut },
  pull,
  navigation,
  onOpenCi,
}: {
  readonly facts: PullFacts;
  readonly pull: ChangeRequest;
  readonly navigation: PageNavigation;
  readonly onOpenCi: () => void;
}) {
  const { t } = useTranslation();
  const left = leftOut ? <LeftOutFact leftOut={leftOut} navigation={navigation} /> : null;

  return (
    <div className="grid justify-items-start gap-1.5 pt-1 pb-2 pointer-coarse:gap-2">
      {isBlocked ? null : left}
      {state ? <StateFact state={state} pull={pull} /> : null}
      {isBlocked ? left : null}
      {/* A link that leaves the page, so with a chevron and blue. */}
      <div className="ml-5.5 flex min-h-5 items-center text-body-sm pointer-coarse:-mt-3 pointer-coarse:-mb-2 pointer-coarse:min-h-11 pointer-coarse:text-body-md">
        <TextAction chevron="navigate" onClick={onOpenCi}>
          {t('git.page.action.ci')}
        </TextAction>
      </div>
    </div>
  );
}

/** The pull requests of the branch, newest first, and creating one. */
export function Pulls({
  page,
  navigation,
}: {
  readonly page: RepositoryPageState;
  readonly navigation: PageNavigation;
}) {
  const { t, i18n } = useTranslation();
  const say = useMessage();
  const now = useNow();
  const { model, reads, actions, run, after, links, unread, arePullsUnread } = page;
  const { pulls, unpushed } = model;
  const create = actions.states.create;
  const list = reads.requests?.status === 'available' ? reads.requests : undefined;
  const failure = list?.failure;
  if (unread.has('pulls')) {
    return null;
  }

  // The host has never said whether there are any, or somebody has to sign in: that is worth a line.
  const hasNews =
    failure !== undefined &&
    (list?.readAt === undefined || failure.kind === 'no-credentials' || failure.kind === 'auth');
  if (pulls.length === 0 && !create && !hasNews && !arePullsUnread) {
    return null;
  }

  const open = openPullOf(model);
  const isReasonSaid = create?.kind === 'held' && create.reason !== undefined;

  return (
    <Section
      marker="pulls"
      title={
        list?.provider.term === 'merge-request'
          ? say(titleOf(list.provider))
          : t(pulls.length > 1 ? 'git.page.section.pulls' : 'git.page.section.pull')
      }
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
          {arePullsUnread ? (
            <div
              className="flex flex-wrap items-center gap-x-2 text-body-sm pointer-coarse:text-body-md"
              role="alert"
            >
              <Note>{t('git.page.pullsUnread')}</Note>
              {page.isReading ? null : (
                <TextAction onClick={page.readAgain}>{t('common.refresh')}</TextAction>
              )}
            </div>
          ) : null}
          {list && failure && !arePullsUnread ? (
            <HostNotice
              failure={failure}
              provider={list.provider}
              readAt={list.readAt}
              onRefresh={page.readAgain}
              refreshing={page.isReading}
            />
          ) : null}
          {pulls.length === 0 && create && !isReasonSaid ? (
            <Note>
              {t('git.page.pulls.none')}
              {unpushed.total > 0
                ? ` ${t('git.page.pulls.createPushes', {
                    commits: t('git.page.commits', { count: unpushed.total }),
                  })}`
                : null}
            </Note>
          ) : null}
        </>
      }
    >
      {pulls.length === 0 || !list ? null : (
        <div>
          {pulls.map((pull, index) => (
            <div key={pull.number}>
              <Row
                {...entryOf(navigation, { show: 'pull', item: String(pull.number) })}
                data-pull-request={pull.number}
              >
                <span className="grid min-w-0 flex-1">
                  <span className="line-clamp-2 wrap-anywhere" title={pull.title}>
                    <span className="text-content-secondary">{pull.reference}</span> {pull.title}
                  </span>
                  {pull === open ? null : (
                    <span className="flex items-center gap-2 text-body-sm text-content-secondary">
                      <ChangeRequestIcon changeRequest={pull} size="sm" />
                      {pull.state === 'open'
                        ? t('git.changeRequests.open')
                        : say(endedText(pull, list.integration, now, i18n.language))}
                    </span>
                  )}
                </span>
              </Row>
              {index === 0 ? (
                <Facts
                  facts={pullFacts(model, pull, {
                    list,
                    now,
                    locale: i18n.language,
                    pushed: after.pushed,
                  })}
                  pull={pull}
                  navigation={navigation}
                  onOpenCi={() => links.onOpenPullRequest(pull.number)}
                />
              ) : null}
            </div>
          ))}
        </div>
      )}
    </Section>
  );
}
