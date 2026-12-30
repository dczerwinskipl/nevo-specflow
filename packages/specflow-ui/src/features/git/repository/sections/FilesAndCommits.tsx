import type { ReactNode } from 'react';
import { InlineNote, Skeleton } from '@nevo/ui';
import { useTranslation } from 'react-i18next';
import { useMessage } from '../../../../i18n/message';
import { productIcons } from '../../../../shared/product-icons';
import { UpdateProgress } from '../../branch-update/UpdateProgress';
import { GitNotice } from '../../remote/GitNotice';
import type { RemoteNotice } from '../../remote/outcomes';
import type { ActionId } from '../model/actions';
import { isFolded } from '../model/lists';
import type { Commits, PageFile } from '../model/model';
import type { RepositoryPageState } from '../page/useRepositoryPage';
import { entryOf, type PageNavigation } from './navigation';
import { CommitRow, FileRow, LabelRow, More, Said } from './Row';
import { Note, Section, type SectionAction } from './Section';
import { WayOutLink } from './WayOutLink';

export interface SectionProps {
  readonly page: RepositoryPageState;
  readonly navigation: PageNavigation;
  /** How many rows of a folded list the page shows. */
  readonly shown: number;
}

const actionOf = (
  page: RepositoryPageState,
  id: ActionId,
  label: string,
): SectionAction | undefined => {
  const state = page.actions.states[id];

  return (
    state && {
      label,
      state,
      onPress: page.run[id],
      wayOut: state.kind === 'held' ? <WayOutLink to={state.wayOut} page={page} /> : undefined,
    }
  );
};

/** Why the last push or pull did nothing: what it is about stands under it. */
const Failed = ({ notice }: { readonly notice: RemoteNotice | undefined }) =>
  notice ? <GitNotice tone={notice.tone} text={notice.text} detail={notice.detail} /> : null;

/** The first files of a list, and the way to all of them. */
function Files({
  files,
  list,
  shown,
  navigation,
}: Pick<SectionProps, 'navigation' | 'shown'> & {
  readonly files: readonly PageFile[];
  readonly list: 'uncommitted' | 'conflict';
}) {
  const { t } = useTranslation();
  const isLong = isFolded(files.length);

  return (
    <div>
      {(isLong ? files.slice(0, shown) : files).map((file) => (
        <FileRow
          key={file.path}
          file={file}
          {...entryOf(navigation, { show: list, item: file.path })}
        />
      ))}
      {isLong && navigation.beside !== list ? (
        <More list={list} onPress={() => navigation.onShow({ list })}>
          {t('git.page.showAll', { count: files.length })}
        </More>
      ) : null}
    </div>
  );
}

/** The first commits, the way to all of them, and what they change together. */
function CommitRows({
  commits,
  list,
  files,
  shown,
  navigation,
}: Pick<SectionProps, 'navigation' | 'shown'> & {
  readonly commits: Commits;
  readonly list: 'unpushed' | 'origin' | 'incoming';
  /** How many files all of them change, where it is known. */
  readonly files?: number | undefined;
}) {
  const { t } = useTranslation();
  const { total, first } = commits;
  const isLong = isFolded(total);
  const listed = isLong ? first.slice(0, shown) : first;

  return (
    <div>
      {listed.map((commit) => (
        <CommitRow
          key={commit.sha}
          commit={commit}
          {...entryOf(navigation, { show: 'commit', item: commit.sha })}
        />
      ))}
      {first.length > 0 && listed.length < total && navigation.beside !== list ? (
        <More list={list} onPress={() => navigation.onShow({ list })}>
          {t('git.page.showAll', { count: total })}
        </More>
      ) : null}
      {total > 1 && first.length > 0 && navigation.canOpen({ show: list }) ? (
        <LabelRow
          icon={productIcons.changes}
          label={t('git.page.allChanges')}
          detail={files === undefined ? undefined : t('git.page.files', { count: files })}
          {...entryOf(navigation, { show: list })}
        />
      ) : null}
    </div>
  );
}

export function Uncommitted({ page, navigation, shown }: SectionProps) {
  const { t } = useTranslation();
  const { files } = page.model;

  return files.length === 0 ? null : (
    <Section
      marker="uncommitted"
      title={t('git.page.section.uncommitted')}
      count={files.length}
      action={actionOf(page, 'commit', t('git.page.action.commit'))}
    >
      <Files files={files} list="uncommitted" shown={shown} navigation={navigation} />
    </Section>
  );
}

export function Unpushed({ page, navigation, shown }: SectionProps) {
  const { t } = useTranslation();
  const { model, after, remote } = page;
  const action = actionOf(page, 'push', t('git.page.action.push'));
  // Pushed: the branch line says it, and the commits of before are not shown as if they waited.
  if ((model.unpushed.total === 0 && !action) || after.outdated.has('unpushed')) {
    return null;
  }

  return (
    <Section
      marker="unpushed"
      title={t('git.page.section.unpushed')}
      count={model.unpushed.total}
      action={action}
      lead={
        <>
          {model.unpushed.total === 0 ? (
            <Note>{t('git.page.remoteBehind', { remote: model.remote ?? '' })}</Note>
          ) : null}
          <Failed notice={remote?.pushNotice} />
        </>
      }
    >
      {model.unpushed.total === 0 ? null : (
        <CommitRows
          commits={model.unpushed}
          list="unpushed"
          shown={shown}
          navigation={navigation}
        />
      )}
    </Section>
  );
}

export function OnRemote({ page, navigation, shown }: SectionProps) {
  const { t } = useTranslation();
  const { model, after, remote, upstream } = page;
  const { origin, notPublished } = model;
  if (origin.total === 0 || after.outdated.has('origin')) {
    return null;
  }

  return (
    <Section
      marker="origin"
      title={t('git.page.section.origin', { remote: model.remote ?? '' })}
      count={origin.total}
      action={actionOf(
        page,
        'pull',
        t(upstream.isDiverged ? 'git.page.action.pullAndMerge' : 'git.page.action.pull'),
      )}
      lead={
        <>
          {upstream.isDiverged ? (
            <Note>{t('git.page.origin.merges', { count: notPublished })}</Note>
          ) : null}
          <Failed notice={remote?.pullNotice} />
          {upstream.failure ? <GitNotice tone="danger" text={upstream.failure} /> : null}
        </>
      }
    >
      <CommitRows commits={origin} list="origin" shown={shown} navigation={navigation} />
    </Section>
  );
}

/** What an update brings, and which files it would stop at: known before anything is merged. */
export function Incoming({ page, navigation, shown }: SectionProps) {
  const { t } = useTranslation();
  const say = useMessage();
  const { model, after, update, unread } = page;
  const { incoming, willConflict, bothSides, target = '' } = model;
  if (incoming.total === 0 || after.outdated.has('incoming')) {
    return null;
  }

  const met = willConflict.map((path): PageFile => ({ path, status: 'M' }));
  const isRunning = update.isRunning;
  const isHintListed =
    met.length === 0 &&
    bothSides.count > 0 &&
    bothSides.paths.length === bothSides.count &&
    !isFolded(bothSides.count);
  let known: ReactNode = null;
  if (model.merge) {
    known = <Note>{t('git.page.incoming.merging')}</Note>;
  } else if (isRunning) {
    known = <UpdateProgress stage={update.stage} integration={target} />;
  } else if (met.length > 0) {
    known = (
      <Said isInSection icon="triangle-alert" tone="text-status-attention">
        {t('git.page.incoming.conflict', { count: met.length })}
      </Said>
    );
  } else if (bothSides.count > 0) {
    known = (
      <Said isInSection icon="info">
        {t('git.page.incoming.bothSides', { count: bothSides.count })}
      </Said>
    );
  } else if (unread.has('comparison')) {
    known = <Skeleton className="h-4 w-40" />;
  }

  return (
    <Section
      marker="incoming"
      title={t('git.page.section.incoming', { target })}
      count={incoming.total}
      // While it runs its progress says so, not a button that waits.
      action={isRunning ? undefined : actionOf(page, 'update', t('git.page.action.update'))}
      lead={
        <>
          {/* Of an open merge its own section says it. */}
          {update.refusal && !model.merge ? (
            <div role="alert">
              <InlineNote tone="danger">{say(update.refusal)}</InlineNote>
            </div>
          ) : null}
          {known}
        </>
      }
    >
      {met.length > 0 ? (
        <div className="pb-1">
          <Files files={met} list="conflict" shown={shown} navigation={navigation} />
        </div>
      ) : null}
      {/* Without a known conflict they are only a hint: a long list of them says nothing. */}
      {isHintListed && !isRunning ? (
        <div className="pb-1">
          {bothSides.paths.map((path) => (
            <FileRow
              key={path}
              file={{ path, status: 'M' }}
              // It opens all the changes at that file, so their row is the marked one.
              selected={false}
              onOpen={
                navigation.canOpen({ show: 'incoming' })
                  ? () => navigation.onShow({ show: 'incoming', file: path })
                  : undefined
              }
            />
          ))}
        </div>
      ) : null}
      {isFolded(incoming.total) && isFolded(met.length) ? (
        // Two long lists in one section: the files need a decision, the commits only a way in.
        <div>
          <LabelRow
            icon={productIcons.commit}
            label={t('git.page.allCommits')}
            detail={String(incoming.total)}
            list="incoming"
            selected={navigation.beside === 'incoming'}
            onOpen={() => navigation.onShow({ list: 'incoming' })}
          />
          {navigation.canOpen({ show: 'incoming' }) ? (
            <LabelRow
              icon={productIcons.changes}
              label={t('git.page.allChanges')}
              {...entryOf(navigation, { show: 'incoming' })}
            />
          ) : null}
        </div>
      ) : (
        <CommitRows commits={incoming} list="incoming" shown={shown} navigation={navigation} />
      )}
    </Section>
  );
}
