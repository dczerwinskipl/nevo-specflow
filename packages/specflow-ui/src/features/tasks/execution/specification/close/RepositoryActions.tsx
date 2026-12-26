import { useTranslation } from 'react-i18next';
import { Button } from '@nevo/ui';
import type { RepositoryBlocker } from '@nevo/specflow-contracts/specs';

/** Only an update of the branch, on Repository, clears it. */
const isClearedByUpdate = ({ kind }: RepositoryBlocker) =>
  kind === 'merge-conflict' || kind === 'several-merge-bases';

/** An update of the branch that waits in conflicts leaves its merge open in the checkout. */
const mergeIsOpen = (repository: readonly RepositoryBlocker[]) =>
  repository.some(
    (blocker) =>
      blocker.kind === 'git-operation-in-progress' && blocker.checkout === 'specification',
  );

/** The blockers to show: an update that waits in conflicts is not asked for again. */
export const shownBlockers = (repository: readonly RepositoryBlocker[]) =>
  mergeIsOpen(repository)
    ? repository.filter((blocker) => !isClearedByUpdate(blocker))
    : repository;

/**
 * The way on from what stops the branch: Open repository for an update that is not finished, Update
 * branch where only that helps, each with Check again beside it; else Check again.
 */
export function RepositoryActions({
  repository,
  updateUnfinished = false,
  onDismiss,
  onCheckAgain,
  onOpenRepository,
}: {
  readonly repository: readonly RepositoryBlocker[];
  readonly updateUnfinished?: boolean;
  readonly onDismiss: () => void;
  readonly onCheckAgain: () => void;
  /** Without it there is no way to Repository from here: only Check again. */
  readonly onOpenRepository?: () => void;
}) {
  const { t } = useTranslation();
  const finishesUpdate = updateUnfinished || mergeIsOpen(repository);
  const leads = onOpenRepository && (finishesUpdate || repository.some(isClearedByUpdate));

  return leads ? (
    <>
      <Button data-initial-focus="" variant="secondary" onClick={onCheckAgain}>
        {t('workflowExecution.close.checkAgain')}
      </Button>
      <Button onClick={onOpenRepository}>
        {finishesUpdate ? t('git.repository.openRepository') : t('git.branchUpdate.update')}
      </Button>
    </>
  ) : (
    <>
      <Button data-initial-focus="" variant="secondary" onClick={onDismiss}>
        {t('workflowExecution.exit.dismiss')}
      </Button>
      <Button onClick={onCheckAgain}>{t('workflowExecution.close.checkAgain')}</Button>
    </>
  );
}
