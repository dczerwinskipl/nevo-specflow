import type { ReactNode } from 'react';
import { useNavigate } from '@tanstack/react-router';
import { cn } from '@nevo/ui';
import { useTranslation } from 'react-i18next';
import { useApplicationCollection } from '../../../app/navigation/ApplicationLocation';
import { TextAction } from '../../../shared/actions';
import { useCheckoutGitState } from '../read-model';

/**
 * A commit or its retry (`children`). While a merge in the checkout is unfinished Git refuses every
 * commit, so why it waits and the way to the Repository screen, where the merge ends, stand in its
 * place.
 */
export function CommitUnlessMerging({
  specId,
  className,
  children,
}: {
  readonly specId: string;
  /** Places the line, where the button it stands for stands elsewhere than the text above. */
  readonly className?: string;
  readonly children: ReactNode;
}) {
  const merging = useCheckoutGitState(specId).state?.operation?.kind === 'merge';

  return merging ? <MergeInProgressLine specId={specId} className={className} /> : children;
}

/** `onOpenRepository`: what a dialog does instead of only navigating (it closes first). */
export function MergeInProgressLine({
  specId,
  className,
  onOpenRepository,
}: {
  readonly specId: string;
  readonly className?: string | undefined;
  readonly onOpenRepository?: (() => void) | undefined;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const collection = useApplicationCollection();

  return (
    <p className={cn('text-body-sm text-content-secondary', className)} data-merge-in-progress="">
      {t('git.panel.mergeInProgress')}
      {' · '}
      <TextAction
        onClick={
          onOpenRepository ??
          (() =>
            void navigate({
              to: '/specs/$specId/repository',
              params: { specId },
              search: { collection },
            }))
        }
      >
        {t('git.repository.openRepository')}
      </TextAction>
    </p>
  );
}
