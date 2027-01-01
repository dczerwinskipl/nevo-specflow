import { EmptyState, Skeleton } from '@nevo/ui';
import { Lock } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useMessage } from '../../../../i18n/message';
import { TextAction } from '../../../../shared/actions';
import { productIcons } from '../../../../shared/product-icons';
import { ExternalLink } from '../../change-requests/ExternalLink';
import type { BranchRef } from '../../read-model';
import type { Shown } from '../model/selection';

/** Nothing was changed yet, or a branch by its name has nothing that is not elsewhere. */
export function NoChanges({
  of,
  shown: { why },
}: {
  /** Whose branch it is. */
  readonly of: BranchRef;
  readonly shown: Extract<Shown, { kind: 'nothing' }>;
}) {
  const { t } = useTranslation();
  const say = useMessage();
  const isNamed = typeof of !== 'string';

  return (
    <EmptyState
      variant="pane"
      icon={productIcons.changes}
      title={t(isNamed ? 'git.page.noChanges.title' : 'git.page.nothingYet')}
      description={isNamed ? why && say(why) : t('git.page.nothingYetText')}
    />
  );
}

/** The shape of a diff, until it is known which one. */
export function ShownLoading() {
  const { t } = useTranslation();

  return (
    <div
      className="grid content-start gap-3 p-4"
      role="status"
      aria-label={t('git.page.loading')}
      data-diff-loading=""
    >
      <Skeleton className="h-5 w-72 max-w-full" />
      <Skeleton className="mt-2 h-10 w-full" />
      {['w-3/4', 'w-1/2', 'w-2/3', 'w-5/6', 'w-2/5', 'w-3/5', 'w-1/3'].map((width) => (
        <Skeleton key={width} className={`h-4 ${width}`} />
      ))}
    </div>
  );
}

export type NotThere = Extract<Shown, { kind: 'gone' | 'unread' | 'no-right' | 'pull-unreadable' }>;

export const isNotThere = (shown: Shown): shown is NotThere =>
  shown.kind === 'gone' ||
  shown.kind === 'unread' ||
  shown.kind === 'no-right' ||
  shown.kind === 'pull-unreadable';

/** What a link asked for cannot be shown: why, and what to do. */
export function NotShown({
  of,
  shown,
  onReadAgain,
}: {
  /** Whose branch it is. */
  readonly of: BranchRef;
  readonly shown: NotThere;
  readonly onReadAgain: () => void;
}) {
  const { t } = useTranslation();
  if (shown.kind === 'no-right') {
    const [title, description] =
      shown.what === 'worktree' && typeof of !== 'string'
        ? // It can be a right, or a read that failed: nobody says which.
          [t('git.page.noRight.files'), t('git.page.gone.pullText')]
        : shown.what === 'worktree'
          ? [t('git.page.noRight.worktree'), t('git.page.noRight.worktreeText')]
          : [t('git.page.noRight.view'), t('git.page.noRight.viewText')];

    return <EmptyState variant="pane" icon={Lock} title={title} description={description} />;
  }

  if (shown.kind === 'unread') {
    return (
      <EmptyState
        variant="pane"
        icon={shown.what === 'commit' ? productIcons.commit : productIcons.changes}
        title={t(`git.page.notReadShown.${shown.what}`)}
        actions={<TextAction onClick={onReadAgain}>{t('common.refresh')}</TextAction>}
      />
    );
  }

  if (shown.kind === 'pull-unreadable') {
    return (
      <EmptyState
        variant="pane"
        icon={productIcons.changes}
        title={
          shown.allIn === undefined
            ? t('git.page.pullUnreadable')
            : t('git.next.allIn', { target: shown.allIn })
        }
        description={t(
          shown.allIn === undefined ? 'git.page.pullUnreadableText' : 'git.page.pullAllInText',
        )}
        actions={<ExternalLink href={shown.url}>{t('git.page.openPull')}</ExternalLink>}
      />
    );
  }

  return (
    <EmptyState
      variant="pane"
      icon={shown.what === 'commit' ? productIcons.commit : productIcons.changes}
      title={t(`git.page.gone.${shown.what}`)}
      description={t(`git.page.gone.${shown.what}Text`)}
    />
  );
}
