import { useTranslation } from 'react-i18next';
import { Button, EmptyState } from '@nevo/ui';
import { isApiError } from '../../../../api';
import { productIcons } from '../../../../shared/product-icons';
import { sourceUnavailableCause } from '../api';
import { shortSha } from '../identity/identity';

/** The commit-level states (changes-viewer.md, "States") that replace the list. */
export type CommitStateKind = 'not-found' | 'unavailable' | 'denied' | 'empty';

/** What a manifest read's failure means to the owner. */
export function commitStateOf(error: unknown): Exclude<CommitStateKind, 'empty'> {
  if (isApiError(error)) {
    if (error.kind === 'forbidden') {
      return 'denied';
    }

    // Only the commit itself missing reads "not in the repository"; any other 404 (the
    // Specification, a route) is the generic state below.
    if (error.code === 'COMMIT_NOT_FOUND') {
      return 'not-found';
    }
  }

  // Git off, an unavailable checkout, a server or network failure: reading again may help.
  return 'unavailable';
}

/**
 * One layout for every commit-level state: the pane's `EmptyState` with its icon,
 * title and one explanatory line, Retry only where reading again can help.
 */
export function CommitState({
  kind,
  sha,
  error,
  onRetry,
}: {
  readonly kind: CommitStateKind;
  readonly sha: string;
  /** The manifest read's failure: the Runtime's reason of an unavailable repository. */
  readonly error?: unknown;
  readonly onRetry: () => void;
}) {
  const { t } = useTranslation();
  const short = shortSha(sha);

  switch (kind) {
    case 'not-found':
      return (
        <EmptyState
          variant="pane"
          icon="circle-alert"
          title={t('git.changes.notFoundTitle')}
          description={t('git.changes.notFoundDescription', { sha: short })}
          data-changes-state={kind}
        />
      );
    case 'denied':
      return (
        <EmptyState
          variant="pane"
          icon="ban"
          title={t('git.changes.deniedTitle')}
          description={t('git.changes.deniedDescription')}
          data-changes-state={kind}
        />
      );
    case 'empty':
      return (
        <EmptyState
          variant="pane"
          icon={productIcons.commit}
          title={t('git.changes.emptyTitle')}
          description={t('git.changes.emptyDescription', { sha: short })}
          data-changes-state={kind}
        />
      );
    case 'unavailable': {
      const cause = sourceUnavailableCause(error);
      const description =
        cause === 'git-off'
          ? t('git.changes.unavailableGitOff')
          : cause === 'checkout-unavailable'
            ? t('git.changes.unavailableCheckout')
            : cause === 'git-timeout'
              ? t('git.changes.unavailableTimeout')
              : cause === 'git-version-unsupported'
                ? t('git.changes.unavailableGitVersion')
                : t('git.changes.unavailableOther');

      return (
        <EmptyState
          variant="pane"
          icon="triangle-alert"
          title={t('git.changes.unavailableTitle')}
          description={description}
          actions={
            <Button variant="secondary" onClick={onRetry}>
              {t('git.changes.retry')}
            </Button>
          }
          data-changes-state={kind}
        />
      );
    }
  }
}
