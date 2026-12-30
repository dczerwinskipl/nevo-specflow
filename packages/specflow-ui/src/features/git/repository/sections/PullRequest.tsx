import { Icon, Skeleton, Spinner, type IconGlyph } from '@nevo/ui';
import type { ChangeRequest } from '@nevo/specflow-contracts/specs';
import { useTranslation } from 'react-i18next';
import { useMessage } from '../../../../i18n/message';
import { TextAction } from '../../../../shared/actions';
import { useNow } from '../../../../shared/operations/panel/relativeTime';
import { Counts } from '../../changes/list/fileParts';
import { ExternalButton } from '../../change-requests/ExternalLink';
import { HostNotice } from '../../change-requests/HostNotice';
import { isOffered } from '../../change-requests/merge/mergeRequest';
import { MergeRunDialog, MergeRunLine } from '../../change-requests/merge/RequestedMerge';
import { usePullRequestMerge } from '../../change-requests/merge/usePullRequestMerge';
import { ChangeRequestIcon, CiStateIcon } from '../../change-requests/stateIcons';
import { usePullRequestRead } from '../../change-requests/usePullRequestRead';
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
import { knownLeftOut, NextStepLink, stepOf } from './NextStep';
import { Row } from './Row';
import { Note, Section } from './Section';

interface Props {
  readonly page: BranchPageState;
  readonly navigation: PageNavigation;
}

export interface PullRequestProps extends Props {
  /** Whose reads and merges of the pull request these are. */
  readonly specId: string;
  /** Where the focus goes when the dialog of the merge closes. */
  readonly onCloseAutoFocus: (event: Event) => void;
}

const LINE = 'flex min-w-0 items-start gap-2 text-body-sm pointer-coarse:text-body-md';
/** Text actions under the lines, in line with their text; on touch each has its 44 px. */
const LINKS =
  'flex min-h-6 flex-wrap items-center gap-x-4 text-body-sm empty:hidden pointer-coarse:min-h-11 pointer-coarse:text-body-md';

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
      className="inline-flex items-baseline gap-x-[0.28em] text-body-sm whitespace-nowrap text-content-muted pointer-coarse:basis-full"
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

function usePullContext({ after, remote }: BranchPageState, list: PullRequestList): PullContext {
  const { i18n } = useTranslation();
  const now = useNow();

  return {
    list,
    now,
    locale: i18n.language,
    pushed: after.pushed,
    fetch:
      remote?.fetch.isRunning || remote?.fetch.isRefreshing
        ? 'running'
        : remote?.fetch.run && 'allowed',
  };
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

/** The open one leads the page: how it stands, how much it brings, what it leaves out, what is next. */
function OpenPull({
  page,
  navigation,
  specId,
  onCloseAutoFocus,
  list,
  pull: listed,
}: PullRequestProps & { readonly list: PullRequestList; readonly pull: ChangeRequest }) {
  const { t } = useTranslation();
  const { model } = page;
  const { provider, failure } = list;
  // The list is enough to show it. A merge that was asked for is followed closer.
  const { read, shown } = usePullRequestRead(specId, listed, { onlyForMerge: true });
  const pull = shown ?? listed;
  const context = usePullContext(page, list);
  const { outdated, ci, said: ofPull } = openPullState(model, pull, context);
  // It has nothing more to bring: what it waits for is not the next thing.
  const said =
    page.next.kind === 'integrated' && page.next.line
      ? { icon: 'passed' as const, first: page.next.line.text }
      : ofPull;
  const isOutdated = outdated !== undefined;
  // Of before a read that failed, it can be anything by now.
  const isUnread = failure !== undefined || !model.arePullsRead;
  const merge = usePullRequestMerge({
    specId,
    provider,
    changeRequest: pull,
    read,
    can: list.can,
    stale: isOutdated || isUnread,
  });
  // Merged a moment ago: the list says it with its next read.
  const isEnded = pull.state !== 'open';
  const step = merge.line || isEnded ? undefined : stepOf(page);
  const mayMerge = isOffered(pull) && list.can.merge && !isOutdated && !isUnread && !merge.line;
  const mergeLabel = t(
    pull.merge?.via === 'queue' ? 'git.changeRequests.mergeDialog.queue' : 'git.page.action.merge',
  );
  const leftOut = knownLeftOut(page, pull);
  const isHeld = page.isHostAwaited || page.isNextHeld;
  const openCi = () => page.links.onOpenPullRequest(pull.number);
  const name = `${t(`git.changeRequests.one.${provider.term}`)} ${pull.reference}`;

  return (
    <Section
      marker="pulls"
      title={name}
      action={
        step === 'ci'
          ? { label: t('git.page.action.ci'), state: { kind: 'ready' }, onPress: openCi }
          : step === 'merge'
            ? {
                label: mergeLabel,
                state: { kind: isHeld ? 'held' : 'ready' },
                onPress: merge.open,
              }
            : undefined
      }
      link={
        step === 'host' ? (
          <ExternalButton
            href={pull.url}
            about={t(`git.page.action.openPullAt.${provider.id}`, { reference: pull.reference })}
          >
            {t('git.page.action.openPull')}
          </ExternalButton>
        ) : undefined
      }
    >
      {/* The row has space of its own around its title. */}
      <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-2 *:data-pull-request:-mb-1">
        <Row
          {...entryOf(navigation, { show: 'pull', item: String(pull.number) })}
          data-pull-request={pull.number}
        >
          {/* The focus comes here after it was created, past the heading that names it. */}
          <span className="sr-only">{name},</span>{' '}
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
        {merge.line ? (
          <div data-merge-state={merge.progress?.kind}>
            <MergeRunLine merge={merge} />
          </div>
        ) : isEnded ? (
          <Said said={endedSummary(model, pull, context)} pull={pull} />
        ) : said ? (
          <Said said={said} pull={pull} />
        ) : null}
        {/* The rows bring their own space: it comes up into the gap above, and on touch into the end. */}
        <div className="-mt-1 ml-5.5 grid min-w-0 pointer-coarse:-mt-3 pointer-coarse:-mb-2">
          <div className={LINKS}>
            <NextStepLink page={page} step={step} />
          </div>
          <div className={LINKS}>
            {step === 'ci' ? null : (
              // A link that leaves the page, so with a chevron and blue.
              <TextAction chevron="navigate" onClick={openCi}>
                {t('git.page.action.ci')}
              </TextAction>
            )}
            {mayMerge && step !== 'merge' ? (
              // The confirmation names what the merge leaves out: it waits until that is known.
              <TextAction disabled={isHeld || leftOut === undefined} onClick={merge.open}>
                {mergeLabel}
              </TextAction>
            ) : null}
          </div>
        </div>
      </div>
      <MergeRunDialog merge={merge} leftOut={leftOut} onCloseAutoFocus={onCloseAutoFocus} />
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
export function PullRequest(props: PullRequestProps) {
  const { page, navigation } = props;
  const { t } = useTranslation();
  const { model, reads, actions, run, unread, arePullsUnread } = page;
  if (unread.has('pulls')) {
    return <PullLoading />;
  }

  const list = reads.requests?.status === 'available' ? reads.requests : undefined;
  const open = openPullOf(model);
  if (list && open) {
    return <OpenPull key={open.number} {...props} list={list} pull={open} />;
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
