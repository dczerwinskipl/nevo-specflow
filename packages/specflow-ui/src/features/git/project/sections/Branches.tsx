import { useMemo, type ReactNode } from 'react';
import { InlineNote, Spinner } from '@nevo/ui';
import { Link } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { useMessage } from '../../../../i18n/message';
import { TextAction, textActionClassName } from '../../../../shared/actions';
import { useNow } from '../../../../shared/operations/panel/relativeTime';
import { HostNotice } from '../../change-requests/HostNotice';
import { moment } from '../../change-requests/changeRequestView';
import { LINKS, Note, Section } from '../../repository/sections/Section';
import { dayText } from '../../repository/times';
import { worktreeFact } from '../model/branchFacts';
import { activeSpecification, branchEntries, summaryOf } from '../model/branchWork';
import type { ShownRepository } from '../useProjectRepository';
import { BranchRows, branchPage, useBranchLines } from './BranchRows';
import { ListRow } from './ListRow';

/** What the first look needs; the others are one press away. */
const SHOWN = 5;

export function useBranchEntries({ repository, host }: ShownRepository) {
  return useMemo(() => branchEntries(repository, host.data), [repository, host.data]);
}

/** Whether the merges of the branches are known, where nothing else on the page says it. */
export function MergesNote({ repository, host }: ShownRepository): ReactNode {
  const { t, i18n } = useTranslation();
  const now = useNow();
  const branch = repository.integration?.branch;
  if (!repository.remote || branch === undefined) {
    return null;
  }

  if (host.isPending) {
    return (
      <p
        className="flex items-center gap-1.5 text-body-sm text-content-secondary pointer-coarse:text-body-md"
        role="status"
      >
        <Spinner size="sm" />
        {t('git.project.branches.checking', { branch })}
      </p>
    );
  }

  const { data } = host;
  // The pull requests stand above and say why the host is silent.
  if (data?.status !== 'available' || data.failure || !data.merges.failure) {
    return null;
  }

  const { readAt } = data.merges;

  return (
    <InlineNote
      announce="status"
      actions={
        <TextAction
          className="ml-auto"
          disabled={host.isFetching}
          onClick={() => void host.refetch()}
        >
          {t('common.refresh')}
        </TextAction>
      }
    >
      {[
        t('git.project.branches.unchecked', { branch }),
        ...(readAt ? [t('git.page.dataFrom', { time: moment(readAt, now, i18n.language) })] : []),
      ].join(' ')}
    </InlineNote>
  );
}

/** On a page without the pull requests: why the counts may have commits that were merged. */
export function HostSilence({ host }: ShownRepository): ReactNode {
  const { data } = host;

  return data?.status === 'available' && data.failure ? (
    <HostNotice
      failure={data.failure}
      provider={data.provider}
      readAt={data.readAt}
      onRefresh={() => void host.refetch()}
      refreshing={host.isFetching}
    />
  ) : null;
}

/** The branches with commits that are nowhere else, the newest first, and the way to all of them. */
export function Branches({
  page,
  isOpen,
  onToggle,
}: {
  readonly page: ShownRepository;
  /** All of the ones with such commits are listed. */
  readonly isOpen: boolean;
  readonly onToggle: () => void;
}) {
  const { t } = useTranslation();
  const { repository } = page;
  const entries = useBranchEntries(page);
  const { total } = repository.branches;
  const summary = useMemo(() => summaryOf(entries, total), [entries, total]);
  const { waiting, areMergesKnown, uncounted, others } = summary;
  const remote = repository.remote?.name;
  const listed = useMemo(
    () =>
      remote === undefined
        ? entries.filter(({ isIntegration }) => !isIntegration).slice(0, SHOWN)
        : isOpen
          ? waiting
          : waiting.slice(0, SHOWN),
    [remote, entries, waiting, isOpen],
  );
  const rows = useBranchLines(listed);
  const isWaiting = remote !== undefined && waiting.length > 0;
  const title = !isWaiting
    ? t('git.project.branches.title')
    : areMergesKnown
      ? t('git.project.branches.unpushed')
      : t('git.project.branches.notOnRemote', { remote });

  return (
    <Section
      marker="project-branches"
      title={title}
      count={isWaiting ? String(waiting.length) : undefined}
      lead={
        <>
          {others === 0 ? (
            <Note>{t('git.project.branches.none')}</Note>
          ) : remote !== undefined && !isWaiting && uncounted === 0 ? (
            <Note>{t('git.project.branches.allPushed')}</Note>
          ) : null}
          {isWaiting ? <MergesNote {...page} /> : null}
          {uncounted > 0 ? (
            <Note>{t('git.project.branches.uncounted', { count: uncounted })}</Note>
          ) : null}
          {repository.specificationsUnknown ? (
            <Note>{t('git.project.branches.specificationsUnknown')}</Note>
          ) : null}
        </>
      }
    >
      <div className="min-w-0">
        {listed.length > 0 ? (
          <BranchRows entries={listed} rows={rows} remote={remote ?? ''} label={title} />
        ) : null}
        <div className={LINKS}>
          {isWaiting && waiting.length > SHOWN ? (
            <TextAction aria-expanded={isOpen} onClick={onToggle}>
              {isOpen
                ? t('git.project.branches.showLess')
                : t('git.page.showAll', { count: waiting.length })}
            </TextAction>
          ) : null}
          {others > 0 ? (
            <Link to="/repository/branches" className={textActionClassName}>
              {t('git.project.branches.all', { count: total })}
            </Link>
          ) : null}
        </div>
      </div>
    </Section>
  );
}

/** Commits that only a worktree without a branch holds: no list of branches has them. */
export function DetachedWork({ repository: { detached } }: ShownRepository) {
  const { t, i18n } = useTranslation();
  const say = useMessage();
  const now = useNow();

  return detached.length === 0 ? null : (
    <Section
      marker="project-detached"
      title={t('git.project.detached.title')}
      count={String(detached.length)}
    >
      <ul className="min-w-0">
        {detached.map((work) => {
          const { worktree, commits, head, committedAt } = work;
          const count =
            'unknown' in commits
              ? t('git.project.detached.unknown')
              : t('git.page.commits', { count: commits.count });

          return (
            <li key={`${worktree.name} ${head}`}>
              <ListRow
                name={worktree.name}
                title={worktree.name}
                state={[
                  'partial' in commits && commits.partial
                    ? t('git.project.fact.atLeast', { text: count })
                    : count,
                  say(worktreeFact(worktree)),
                ].join(' · ')}
                date={dayText(committedAt, now, i18n.language)}
                to={branchPage(activeSpecification(work))}
              />
            </li>
          );
        })}
      </ul>
    </Section>
  );
}
