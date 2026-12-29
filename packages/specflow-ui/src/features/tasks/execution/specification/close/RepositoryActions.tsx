import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { Button, DialogDismiss } from '@nevo/ui';
import type { RepositoryBlocker } from '@nevo/specflow-contracts/specs';
import type { IntegrationPull } from '../../../../git';
import type { RowAction } from '../../../../../shared/dialog-status';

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

/** Pull at a row; `onPulled` once nothing more is left to pull. */
export const pullAction = (
  t: TFunction,
  pull: IntegrationPull,
  onPulled: () => void,
  disabled = false,
): RowAction => ({
  label: pull.pending ? t('git.remote.pulling') : t('git.remote.pull'),
  busy: pull.pending,
  disabled,
  onSelect: () => pull.send(onPulled),
});

/**
 * The way on from what stops the branch: Pull for a local integration branch that is out of date (at
 * its row instead when something else stops it too), Open repository for an update that is not
 * finished, Update branch where only that helps, each with Check again beside it; else Check again.
 */
export function RepositoryActions({
  repository,
  updateUnfinished = false,
  pull,
  onDismiss,
  onCheckAgain,
  onOpenRepository,
}: {
  readonly repository: readonly RepositoryBlocker[];
  readonly updateUnfinished?: boolean;
  readonly pull?: IntegrationPull | undefined;
  readonly onDismiss: () => void;
  readonly onCheckAgain: () => void;
  /** Without it there is no way to Repository from here: only Check again. */
  readonly onOpenRepository?: () => void;
}) {
  const { t } = useTranslation();
  const finishesUpdate = updateUnfinished || mergeIsOpen(repository);
  const leads = onOpenRepository && (finishesUpdate || repository.some(isClearedByUpdate));

  if (pull && shownBlockers(repository).length === 1) {
    return (
      <>
        <Button
          data-initial-focus=""
          variant="secondary"
          disabled={pull.pending}
          onClick={onCheckAgain}
        >
          {t('workflowExecution.close.checkAgain')}
        </Button>
        <Button
          disabled={pull.pending}
          aria-busy={pull.pending || undefined}
          onClick={() => pull.send(onCheckAgain)}
        >
          {pull.pending ? t('git.remote.pulling') : t('git.remote.pull')}
        </Button>
      </>
    );
  }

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
      <DialogDismiss data-initial-focus="" onClick={onDismiss}>
        {t('workflowExecution.exit.dismiss')}
      </DialogDismiss>
      <Button onClick={onCheckAgain}>{t('workflowExecution.close.checkAgain')}</Button>
    </>
  );
}
