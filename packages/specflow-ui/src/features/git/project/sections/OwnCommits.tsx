import { useTranslation } from 'react-i18next';
import { useNow } from '../../../../shared/operations/panel/relativeTime';
import { Note, Section } from '../../repository/sections/Section';
import { commitTime } from '../../repository/times';
import type { MoveCommits } from '../move/useMoveCommits';
import type { ShownRepository } from '../useProjectRepository';

/** Commits made on the integration branch here, which the remote does not have. */
export function OwnCommits({
  page: {
    repository: { integration, can },
  },
  move,
}: {
  readonly page: ShownRepository;
  readonly move: MoveCommits;
}) {
  const { t, i18n } = useTranslation();
  const now = useNow();
  const { ahead = 0, commits = [] } = integration?.comparison ?? {};
  if (!integration || ahead === 0) {
    return null;
  }

  return (
    <Section
      marker="project-own-commits"
      title={t('git.project.main.ownCommits', { branch: integration.branch })}
      count={String(ahead)}
      action={
        can.pullIntegration
          ? {
              label: t('git.project.move.action'),
              state:
                move.left === 'sending'
                  ? { kind: 'running', label: { key: 'git.project.move.moving' } }
                  : { kind: 'ready' },
              onPress: move.open,
              marker: 'data-move-commits',
            }
          : undefined
      }
      lead={
        !can.pullIntegration ? (
          <Note>{t('git.project.move.noRight')}</Note>
        ) : move.left === 'stopped' ? (
          <Note>{t('git.project.move.notMoved')}</Note>
        ) : move.left === 'unknown' ? (
          <Note>{t('git.page.sentence', { text: t('git.project.move.unknown.title') })}</Note>
        ) : undefined
      }
    >
      <ul className="grid min-w-0 gap-2">
        {commits.map(({ sha, subject, author, authoredAt }) => (
          <li key={sha} className="grid min-w-0">
            <span
              className="line-clamp-2 text-body-sm wrap-anywhere text-content-primary pointer-coarse:text-body-md"
              title={subject}
            >
              {subject}
            </span>
            <span className="truncate text-body-sm text-content-muted">
              {author.name} · {commitTime(authoredAt, now, i18n.language)}
            </span>
          </li>
        ))}
      </ul>
      {ahead > commits.length ? (
        <Note>{t('git.remote.moreCommits', { count: ahead - commits.length })}</Note>
      ) : null}
    </Section>
  );
}
