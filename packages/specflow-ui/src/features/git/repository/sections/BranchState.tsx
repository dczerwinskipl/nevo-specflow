import type { ReactNode } from 'react';
import { Icon, InlineNote, Skeleton, cn } from '@nevo/ui';
import { Link } from '@tanstack/react-router';
import { Trans, useTranslation } from 'react-i18next';
import { useMessage, type MessageKey } from '../../../../i18n/message';
import { Details, textActionClassName } from '../../../../shared/actions';
import { SettingList } from '../../branch-update/paths';
import { FileRow } from '../../changes/list/FileRow';
import { isNamed } from '../../read-model';
import { GitNotice } from '../../remote/GitNotice';
import { leftOutOf } from '../../remote/leftOut';
import type { RemoteNotice } from '../../remote/outcomes';
import { isStoppedByConflict, type ActionId } from '../model/actions';
import { inOrder, type InOrder } from '../model/inOrder';
import { branchState } from '../model/integration';
import { isFolded } from '../model/lists';
import { isMerged, openPullOf, type PageFile } from '../model/model';
import { stateRows, type RowName } from '../model/rows';
import type { OpenRows } from '../page/useOpenRows';
import type { BranchPageState } from '../page/branchPageState';
import { CommitsInPlace, FilesInPlace } from './InPlace';
import type { PageNavigation } from './navigation';
import { allInText, NextStepLink, stepOf } from './NextStep';
import { Said } from './Row';
import { LINKS, Note, Section, type SectionAction } from './Section';
import { PlainRow, StateRow, UNDER_NAME } from './StateRow';
import { WayOutLink } from './WayOutLink';

export interface BranchPart {
  readonly page: BranchPageState;
  readonly navigation: PageNavigation;
  readonly rows: OpenRows;
}

/** "3 uncommitted files": how many there are is what the eye looks for. */
export const Counted = ({
  i18nKey,
  count,
  values = {},
}: {
  readonly i18nKey: Extract<MessageKey, `git.page.row.${string}`>;
  readonly count: number;
  readonly values?: Readonly<Record<string, string>>;
}) => (
  <Trans
    i18nKey={i18nKey}
    count={count}
    values={{ ...values, count }}
    components={{ count: <span className="font-semibold" /> }}
  />
);

/** What a row that opens in place has from the page. */
export const inPlace = ({ held, isOpen, onToggle }: OpenRows, row: RowName) => ({
  isOpen: isOpen(row),
  isMarked: held === row,
  onToggle: (next: boolean) => onToggle(row, next),
});

function actionOf(page: BranchPageState, id: ActionId, label: string): SectionAction | undefined {
  const state = page.actions.states[id];
  const onPress = page.run[id];

  return (
    state &&
    onPress && {
      label,
      state,
      onPress,
      wayOut: state.kind === 'held' ? <WayOutLink to={state.wayOut} page={page} /> : undefined,
    }
  );
}

/** Why the last push, pull or update did nothing: what it is about stands above it. */
const Failed = ({ notice }: { readonly notice: RemoteNotice | undefined }) =>
  notice ? <GitNotice tone={notice.tone} text={notice.text} detail={notice.detail} /> : null;

function Uncommitted({ page, navigation, rows }: BranchPart) {
  const { t } = useTranslation();
  const { files, fileCount } = page.model;
  const label = <Counted i18nKey="git.page.row.uncommitted" count={fileCount} />;
  const action = actionOf(page, 'commit', t('git.page.action.commit'));
  if (files.length === 0) {
    // Known by their number alone.
    return (
      <PlainRow
        marker="uncommitted"
        label={<span>{label}</span>}
        action={action}
        // Until their list is read it is no failure that it is not there.
        lead={
          page.unread.has('files') ? undefined : <Note>{t('git.page.uncommitted.unnamed')}</Note>
        }
      />
    );
  }

  return (
    <StateRow marker="uncommitted" label={label} action={action} {...inPlace(rows, 'uncommitted')}>
      <FilesInPlace files={files} list="uncommitted" navigation={navigation} />
    </StateRow>
  );
}

function Unpushed({ page, navigation, rows }: BranchPart) {
  const { t } = useTranslation();
  const { model, remote, reads } = page;
  const { unpushed } = model;
  // Commits of the integration branch itself are pushed from no page: they move to a branch of their own.
  const canMove =
    model.isIntegration && reads.remote?.remote ? reads.remote.can.pullIntegration : false;
  const action = actionOf(page, 'push', t('git.page.action.push'));
  // The pull request leaves out these too, and says a larger number than this row.
  const elsewhere =
    openPullOf(model) && model.remoteBranch
      ? leftOutOf(model.remoteBranch, { state: 'open' }).total - unpushed.total
      : 0;
  const lead = (
    <>
      {elsewhere > 0 ? (
        <Note>
          {t(
            unpushed.total > 0 ? 'git.page.unpushed.moreElsewhere' : 'git.page.unpushed.elsewhere',
            {
              count: elsewhere,
              remote: model.remote ?? '',
            },
          )}
        </Note>
      ) : null}
      <Failed notice={remote?.pushNotice} />
      {canMove ? (
        <div className={LINKS}>
          <Link
            to="/repository"
            className={cn(textActionClassName, 'inline-flex min-w-0 items-center gap-1')}
          >
            {t('git.project.move.title')}
            <Icon name="chevron-right" size="sm" aria-hidden="true" className="shrink-0" />
          </Link>
        </div>
      ) : null}
    </>
  );

  return unpushed.total === 0 ? (
    <PlainRow
      marker="unpushed"
      label={t('git.page.remoteBehind', { remote: model.remote ?? '' })}
      action={action}
      lead={lead}
    />
  ) : (
    <StateRow
      marker="unpushed"
      label={<Counted i18nKey="git.page.row.unpushed" count={unpushed.total} />}
      action={action}
      lead={lead}
      {...inPlace(rows, 'unpushed')}
    >
      <CommitsInPlace commits={unpushed} list="unpushed" navigation={navigation} />
    </StateRow>
  );
}

function OnRemote({ page, navigation, rows }: BranchPart) {
  const { t } = useTranslation();
  const { model, remote, reads, upstream } = page;
  const { origin, remoteBranch } = model;
  // The integration branch is only ever moved forward, so with commits of its own it has no pull.
  const hasOwn =
    model.isIntegration && reads.remote?.remote
      ? (reads.remote.integration?.local?.ahead ?? 0) > 0
      : false;

  return (
    <StateRow
      marker="origin"
      label={
        <Counted
          i18nKey="git.page.row.origin"
          count={origin.total}
          values={{ remote: model.remote ?? '' }}
        />
      }
      action={actionOf(
        page,
        'pull',
        t(upstream?.isDiverged ? 'git.page.action.pullAndMerge' : 'git.page.action.pull'),
      )}
      lead={
        <>
          {upstream?.isDiverged ? (
            <Note>{t('git.page.origin.merges', { count: remoteBranch?.ahead ?? 0 })}</Note>
          ) : null}
          {hasOwn ? <Note>{t('git.project.main.diverged', { branch: model.branch })}</Note> : null}
          <Failed notice={remote?.pullNotice} />
          {upstream?.failure ? <GitNotice tone="danger" text={upstream.failure} /> : null}
        </>
      }
      {...inPlace(rows, 'origin')}
    >
      <CommitsInPlace commits={origin} list="origin" navigation={navigation} />
    </StateRow>
  );
}

/** What an update brings, and which files it would stop at: known before anything is merged. */
function Incoming({ page, navigation, rows }: BranchPart) {
  const { t } = useTranslation();
  const say = useMessage();
  const { model, update, namedUpdate } = page;
  const { updateInGit } = page.actions;
  const isUpdating = update?.isRunning === true;
  const { incoming, willConflict, target = '' } = model;
  const action = isUpdating ? undefined : actionOf(page, 'update', t('git.page.action.update'));

  return (
    <StateRow
      marker="incoming"
      label={<Counted i18nKey="git.page.row.incoming" count={incoming.total} values={{ target }} />}
      // While it runs its own section says so, not a button that waits.
      action={action}
      lead={
        <>
          {/* Of an open merge its own section says it. */}
          {update?.refusal && !model.merge ? (
            <div role="alert">
              <InlineNote tone="danger">{say(update.refusal)}</InlineNote>
            </div>
          ) : null}
          {willConflict.length > 0 && !isUpdating ? (
            <Said isInSection icon="triangle-alert" tone="text-status-attention">
              {t(
                isStoppedByConflict(model)
                  ? 'git.page.incoming.conflictInGit'
                  : 'git.page.incoming.conflict',
                { count: willConflict.length },
              )}
            </Said>
          ) : null}
          {updateInGit ? (
            <>
              <Note>{say(updateInGit.reason)}</Note>
              {updateInGit.settings ? (
                <Details label={t('git.branchUpdate.blocker.showSettings')}>
                  <SettingList names={updateInGit.settings} />
                </Details>
              ) : null}
            </>
          ) : null}
          {/* What holds the next one says by itself why the last one did nothing. */}
          <Failed notice={action?.state.kind === 'ready' ? namedUpdate?.notice : undefined} />
          {/* They do not wait for one more merge after this one. */}
          {model.merge || isUpdating ? (
            <Note>{t('git.page.incoming.merging', { count: incoming.total })}</Note>
          ) : null}
        </>
      }
      {...inPlace(rows, 'incoming')}
    >
      <Met page={page} navigation={navigation} />
      <CommitsInPlace commits={incoming} list="incoming" navigation={navigation} />
    </StateRow>
  );
}

/** The files that both sides changed, before the commits that bring them. */
function Met({
  page: { model, unread, update },
  navigation,
}: Pick<BranchPart, 'page' | 'navigation'>) {
  const { t } = useTranslation();
  const { willConflict, bothSides, merge } = model;
  if (merge || update?.isRunning) {
    return null;
  }

  if (willConflict.length > 0) {
    return (
      <div className="pb-1">
        <FilesInPlace
          files={willConflict.map((path): PageFile => ({ path, status: 'M' }))}
          list="conflict"
          navigation={navigation}
        />
      </div>
    );
  }

  if (bothSides.count === 0) {
    return unread.has('comparison') ? <Skeleton className="my-1.5 h-4 w-40" /> : null;
  }

  // Without a known conflict they are only a hint: a long list of them says nothing.
  const isListed = bothSides.paths.length === bothSides.count && !isFolded(bothSides.count);

  return (
    <div className="pb-1">
      <div className="py-1">
        <Said isInSection icon="info">
          {t('git.page.incoming.bothSides', { count: bothSides.count })}
        </Said>
      </div>
      {isListed ? (
        <div className="-mx-2">
          {bothSides.paths.map((path) => (
            // It opens all the changes at that file, so their row is the marked one.
            <FileRow
              key={path}
              opensScreen
              file={{ path, status: 'M' }}
              onOpen={
                navigation.canOpen({ show: 'incoming' })
                  ? () => navigation.onShow({ show: 'incoming', file: path })
                  : undefined
              }
            />
          ))}
        </div>
      ) : null}
    </div>
  );
}

const MARKS = {
  done: { icon: 'check', tone: 'text-status-success' },
  check: { icon: 'triangle-alert', tone: 'text-status-attention' },
  quiet: { icon: 'check', tone: 'text-content-muted' },
} as const satisfies Record<InOrder['mark'], { icon: 'check' | 'triangle-alert'; tone: string }>;

/** What needs nothing, or what the page just did, in one line at the end. */
function InOrderLine({ state: { lines, mark } }: { readonly state: InOrder }) {
  const say = useMessage();

  return (
    <div data-in-order="" {...(mark === 'quiet' ? {} : { role: 'status' })}>
      <Said isInSection {...MARKS[mark]}>
        <span className="flex flex-wrap gap-x-1 text-content-secondary">
          {lines.map((line, index) => (
            <span key={index}>{say(line)}</span>
          ))}
        </span>
      </Said>
    </div>
  );
}

const NOTHING_SAID: InOrder = { mark: 'quiet', lines: [] };

function orderOf(page: BranchPageState, saysNoChanges: boolean): InOrder {
  const { model, after, remote, reads, update, unread, failure, notRead } = page;
  const isBusy =
    model.merge !== undefined ||
    update?.view !== undefined ||
    update?.isRunning === true ||
    remote?.running !== undefined ||
    reads.git?.operation !== undefined ||
    failure !== undefined;
  if (isBusy) {
    return NOTHING_SAID;
  }

  const { said, changes, takenBack } =
    branchState(model, { isRead: !unread.has('comparison') }) ?? {};

  return inOrder(model, {
    news: after.news,
    isFetched:
      reads.remote?.remote === null ||
      (remote !== undefined && !remote.fetch.failure && remote.fetch.at !== undefined),
    isOld: notRead === 'old',
    saysNoChanges,
    // Said of the open pull request already, above it.
    integrated: said?.kind === 'integrated' && !allInText(page) ? said.text : undefined,
    // With something that still waits the branch does not look finished.
    takenBack: changes ? undefined : takenBack?.label,
  });
}

const ROWS = {
  uncommitted: Uncommitted,
  unpushed: Unpushed,
  origin: OnRemote,
  incoming: Incoming,
} as const satisfies Record<ReturnType<typeof stateRows>[number], (part: BranchPart) => ReactNode>;

/**
 * Everything that waits on the branch, from the files on disk to the integration branch: a row for
 * each, which is both its number and the way to its list, and what is in order in one line.
 */
export function BranchState({
  saysNoChanges,
  ...part
}: BranchPart & {
  /** The page itself says that there are no changes. */
  readonly saysNoChanges: boolean;
}) {
  const { t } = useTranslation();
  const { model, actions, after, reads } = part.page;
  const isCloseNext = stepOf(part.page) === 'close';
  // Of a branch that brings nothing more, the next commits of the target are nobody's to take.
  // A Specification is still to be closed, so its page names that instead.
  const isOfName = isNamed(model.ref);
  const isDone = isOfName && isMerged(model);
  const names = stateRows(model, {
    outdated: after.outdated,
    isPushShown:
      actions.states.push !== undefined ||
      // SpecFlow does not send this one, and the branch on the remote is older.
      (isOfName && model.remoteBranch?.state === 'to-push'),
    isUpdated: !isCloseNext && !isDone && reads.close === undefined,
  });
  const order = orderOf(part.page, saysNoChanges);
  // Of an open pull request its own section names it.
  const hasNextStep = isCloseNext && openPullOf(model) === undefined;
  if (names.length === 0 && order.lines.length === 0 && !hasNextStep) {
    return null;
  }

  return (
    <Section marker="state" title={t('git.page.section.state')}>
      <div className="grid min-w-0 gap-2 pointer-coarse:gap-0">
        {names.map((name) => {
          const StateOf = ROWS[name];

          return <StateOf key={name} {...part} />;
        })}
        {order.lines.length > 0 ? (
          <div className={cn('grid gap-1 pb-1', names.length > 0 && 'pointer-coarse:pt-2.5')}>
            <InOrderLine state={order} />
            {order.takenBack ? (
              <InOrderLine state={{ mark: 'check', lines: [order.takenBack] }} />
            ) : null}
          </div>
        ) : null}
        {hasNextStep ? (
          <div className={cn(LINKS, UNDER_NAME, '-mt-2 pointer-coarse:-mb-2')}>
            <NextStepLink page={part.page} step="close" />
          </div>
        ) : null}
      </div>
    </Section>
  );
}
