import { useMemo } from 'react';
import { Link } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { useMessage } from '../../../../i18n/message';
import { TextAction, textActionClassName } from '../../../../shared/actions';
import { useNow } from '../../../../shared/operations/panel/relativeTime';
import { LINKS, Note, Section } from '../../repository/sections/Section';
import { dayText } from '../../repository/times';
import { worktreeFact } from '../model/branchFacts';
import { activeSpecification } from '../model/branchWork';
import type { ShownRepository } from '../useProjectRepository';
import { BranchRows, useBranchLines } from './BranchRows';
import { pageOfSpecification } from './branchPages';
import { useReturnState } from '../visits';
import { ListRow } from './ListRow';
import { BranchNotes } from './Notes';
import { useBranchSummary } from './useBranchEntries';

/** What the first look needs; the others are one press away. */
const SHOWN = 5;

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
  const returnState = useReturnState();
  const { repository } = page;
  const { entries, summary } = useBranchSummary(page);
  const { total } = repository.branches;
  const { waiting, isSomeUnmerged, uncounted, others } = summary;
  const isCut = total > entries.length;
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
  const lines = useBranchLines(listed, remote ?? '');
  const isWaiting = remote !== undefined && waiting.length > 0;
  const title = !isWaiting
    ? t('git.project.branches.title')
    : isSomeUnmerged
      ? t('git.project.branches.unpushed')
      : t('git.project.branches.notOnRemote', { remote });

  return (
    <Section
      marker="project-branches"
      title={title}
      count={isWaiting ? `${waiting.length}${isCut ? '+' : ''}` : undefined}
      lead={
        <>
          {others === 0 ? (
            <Note>{t('git.project.branches.none')}</Note>
          ) : remote !== undefined && !isWaiting && uncounted === 0 && !isCut ? (
            <Note>{t('git.project.branches.allPushed')}</Note>
          ) : null}
          {uncounted > 0 ? (
            <Note>{t('git.project.branches.uncounted', { count: uncounted })}</Note>
          ) : null}
          <BranchNotes page={page} summary={summary} />
        </>
      }
    >
      <div className="min-w-0">
        {listed.length > 0 ? <BranchRows branches={lines} label={title} /> : null}
        <div className={LINKS}>
          {isWaiting && waiting.length > SHOWN ? (
            <TextAction aria-expanded={isOpen} onClick={onToggle}>
              {isOpen
                ? t('git.project.branches.showLess')
                : t('git.page.showAll', { count: waiting.length })}
            </TextAction>
          ) : null}
          {others > 0 ? (
            <Link to="/repository/branches" state={returnState} className={textActionClassName}>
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
          const specId = activeSpecification(work);
          const count =
            'unknown' in commits
              ? t('git.project.detached.unknown')
              : t('git.page.commits', { count: commits.count });

          return (
            <li key={`${worktree.name} ${head}`}>
              <ListRow
                name={worktree.name}
                facts={[
                  'partial' in commits && commits.partial
                    ? t('git.project.fact.atLeast', { text: count })
                    : count,
                  say(worktreeFact(worktree)),
                ]}
                date={dayText(committedAt, now, i18n.language)}
                to={specId === undefined ? undefined : pageOfSpecification(specId)}
              />
            </li>
          );
        })}
      </ul>
    </Section>
  );
}
