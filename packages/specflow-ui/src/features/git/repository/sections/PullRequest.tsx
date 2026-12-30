import { Icon, Skeleton, Spinner, type IconGlyph } from '@nevo/ui';
import type { ChangeRequest } from '@nevo/specflow-contracts/specs';
import { useTranslation } from 'react-i18next';
import { useMessage } from '../../../../i18n/message';
import { TextAction } from '../../../../shared/actions';
import { useNow } from '../../../../shared/operations/panel/relativeTime';
import { Counts } from '../../changes/list/fileParts';
import { HostNotice } from '../../change-requests/HostNotice';
import { ChangeRequestIcon, CiStateIcon } from '../../change-requests/stateIcons';
import { currentPullOf, openPullOf, type PullRequestList } from '../model/model';
import {
  endedSummary,
  openPullState,
  type OpenPullState,
  type PullContext,
  type PullSummary,
} from '../model/pulls';
import type { BranchPageState } from '../page/useRepositoryPage';
import { entryOf, type PageNavigation } from './navigation';
import { Row } from './Row';
import { Note, Section } from './Section';

interface Props {
  readonly page: BranchPageState;
  readonly navigation: PageNavigation;
}

const LINE = 'flex min-w-0 items-start gap-2 text-body-sm pointer-coarse:text-body-md';

const ICONS = {
  ready: { name: 'circle-check', className: 'text-status-success' },
  passed: { name: 'check', className: 'text-content-muted' },
  attention: { name: 'triangle-alert', className: 'text-status-attention' },
  waits: { name: 'clock', className: 'text-content-muted' },
  info: { name: 'info', className: 'text-content-muted' },
} as const satisfies Record<
  Exclude<PullSummary['icon'], 'reading' | 'state'>,
  { name: IconGlyph; className: string }
>;

/** One thing that is said, in at most two lines: the icon belongs to the first, more important one. */
function Said({
  said: { icon, first, second },
  pull,
}: {
  readonly said: PullSummary;
  readonly pull: ChangeRequest;
}) {
  const say = useMessage();

  return (
    <div className={LINE} data-pull-summary={icon}>
      <span className="flex h-[1lh] shrink-0 items-center">
        {icon === 'reading' ? (
          <Spinner size="sm" />
        ) : icon === 'state' ? (
          <ChangeRequestIcon changeRequest={pull} size="sm" />
        ) : (
          <Icon size="sm" {...ICONS[icon]} />
        )}
      </span>
      <span className="grid min-w-0" {...(icon === 'reading' ? { role: 'status' as const } : {})}>
        <span className="text-content-primary">{say(first)}</span>
        {second ? <span className="text-content-secondary">{say(second)}</span> : null}
      </span>
    </div>
  );
}

/** "149 commits · 38 files · +1204 −310": one unit, so a phone puts all of it under CI. */
function Numbers({
  commits,
  totals,
}: {
  readonly commits: number | undefined;
  readonly totals: BranchPageState['pullTotals'];
}) {
  const { t } = useTranslation();
  const parts = [
    ...(commits === undefined ? [] : [t('git.page.commits', { count: commits })]),
    ...(typeof totals === 'object' ? [t('git.page.files', { count: totals.files })] : []),
  ];
  if (parts.length === 0 && totals === undefined) {
    return null;
  }

  return (
    <span
      className="inline-flex items-baseline gap-x-[1ch] text-body-sm whitespace-nowrap text-content-muted"
      data-pull-numbers=""
    >
      {parts.join(' · ')}
      {totals === 'reading' ? (
        <Skeleton className="h-3.5 w-28 self-center" />
      ) : totals && totals.additions + totals.deletions > 0 ? (
        <>
          <span aria-hidden="true">·</span>
          <Counts additions={totals.additions} deletions={totals.deletions} />
        </>
      ) : null}
    </span>
  );
}

/** CI and how much it brings, at once and without opening anything. */
function QuickSummary({
  ci,
  pull,
  totals,
}: {
  readonly ci: OpenPullState['ci'];
  readonly pull: ChangeRequest;
  readonly totals: BranchPageState['pullTotals'];
}) {
  const say = useMessage();
  const numbers = <Numbers commits={pull.commits} totals={totals} />;

  return ci ? (
    <div className={LINE} data-pull-ci={ci.result}>
      <span className="flex h-[1lh] shrink-0 items-center">
        {/* Green is only for one that can be merged. */}
        {ci.result === 'passed' ? (
          <Icon size="sm" {...ICONS.passed} />
        ) : (
          <CiStateIcon state={ci.result} />
        )}
      </span>
      <span className="flex min-w-0 flex-wrap items-baseline gap-x-4">
        <span className="text-content-primary">{say(ci.text)}</span>
        {numbers}
      </span>
    </div>
  ) : (
    <div className="pl-5.5 empty:hidden">{numbers}</div>
  );
}

function usePullContext({ after }: BranchPageState, list: PullRequestList): PullContext {
  const { i18n } = useTranslation();
  const now = useNow();

  return { list, now, locale: i18n.language, pushed: after.pushed };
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

/** The open one leads the page: how it stands, how much it brings, and what it leaves out. */
function OpenPull({
  page,
  navigation,
  list,
  pull,
}: Props & { readonly list: PullRequestList; readonly pull: ChangeRequest }) {
  const { t } = useTranslation();
  const { model } = page;
  const { outdated, ci, said } = openPullState(model, pull, usePullContext(page, list));

  return (
    <Section
      marker="pulls"
      title={`${t(`git.changeRequests.one.${list.provider.term}`)} ${pull.reference}`}
    >
      <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-2">
        <Row
          {...entryOf(navigation, { show: 'pull', item: String(pull.number) })}
          data-pull-request={pull.number}
        >
          <span className="line-clamp-2 min-w-0 flex-1 wrap-anywhere" title={pull.title}>
            {pull.title}
          </span>
        </Row>
        <Unread page={page} list={list} />
        {outdated ? (
          <Said said={outdated} pull={pull} />
        ) : (
          <QuickSummary ci={ci} pull={pull} totals={page.pullTotals} />
        )}
        {said ? <Said said={said} pull={pull} /> : null}
        {/* A link that leaves the page, so with a chevron and blue. */}
        <div className="ml-5.5 flex min-h-7 items-center text-body-sm pointer-coarse:-mb-2 pointer-coarse:min-h-11 pointer-coarse:text-body-md">
          <TextAction chevron="navigate" onClick={() => page.links.onOpenPullRequest(pull.number)}>
            {t('git.page.action.ci')}
          </TextAction>
        </div>
      </div>
    </Section>
  );
}

/** How the last one ended: the branch has no open one. */
function EndedPull({
  page,
  navigation,
  list,
  pull,
}: Props & { readonly list: PullRequestList; readonly pull: ChangeRequest }) {
  return (
    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-2 pb-1">
      <Row
        {...entryOf(navigation, { show: 'pull', item: String(pull.number) })}
        data-pull-request={pull.number}
      >
        <PullName pull={pull} />
      </Row>
      <Said said={endedSummary(page.model, pull, usePullContext(page, list))} pull={pull} />
    </div>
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
        <EndedPull page={page} navigation={navigation} list={list} pull={last} />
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
