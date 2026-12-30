import { useTranslation } from 'react-i18next';
import { Button, EmptyState } from '@nevo/ui';
import { isApiError, isReplacedRepository } from '../../../../api';
import { translateMessage, type Message } from '../../../../i18n/message';
import { productIcons } from '../../../../shared/product-icons';
import { sourceUnavailableCause } from '../api';
import { shortSha } from '../identity/identity';
import type { ChangesSource } from '../source';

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
  source,
  error,
  mergeFile,
  onRetry,
}: {
  readonly kind: CommitStateKind;
  readonly source: ChangesSource;
  /** The manifest read's failure: the Runtime's reason of an unavailable repository. */
  readonly error?: unknown;
  /**
   * Empty: a file of a merge that is the same as in the last commit, as Git leaves a picture both
   * sides changed. `isChoice`: this version is the one to keep; `note`: why there is a choice, where
   * no head says it.
   */
  readonly mergeFile?:
    { readonly isChoice: boolean; readonly note?: Message | undefined } | undefined;
  readonly onRetry: () => void;
}) {
  const { t } = useTranslation();
  const range =
    source.kind === 'range'
      ? { base: shortSha(source.base), head: shortSha(source.head) }
      : undefined;
  const short = source.kind === 'commit' ? shortSha(source.sha) : '';

  // A list with files left out names what is missing in the host's words, not the whole source's.
  if (kind === 'empty' && (source.paths || source.kind === 'worktree')) {
    const isWholeCheckout = !source.paths;

    return (
      <EmptyState
        variant="pane"
        icon={productIcons.changes}
        title={
          isWholeCheckout
            ? t('git.changes.worktreeEmptyTitle')
            : mergeFile
              ? t('git.changes.sameFileTitle')
              : t('git.changes.goneTitle')
        }
        description={
          isWholeCheckout
            ? t('git.changes.worktreeEmptyDescription')
            : mergeFile
              ? [
                  ...(mergeFile.note ? [translateMessage(t, mergeFile.note)] : []),
                  t(
                    mergeFile.isChoice
                      ? 'git.changes.sameFileChoice'
                      : 'git.changes.sameFileDescription',
                  ),
                ].join(' ')
              : source.kind === 'worktree'
                ? t('git.changes.goneUncommittedDescription')
                : t('git.changes.goneDescription')
        }
        data-changes-state={kind}
      />
    );
  }

  switch (kind) {
    case 'not-found':
      return (
        <EmptyState
          variant="pane"
          icon="circle-alert"
          title={range ? t('git.changes.rangeNotFoundTitle') : t('git.changes.notFoundTitle')}
          description={
            range
              ? t('git.changes.rangeNotFoundDescription', range)
              : t('git.changes.notFoundDescription', { sha: short })
          }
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
          icon={range ? productIcons.changes : productIcons.commit}
          title={t('git.changes.emptyTitle')}
          description={
            range
              ? t('git.changes.rangeEmptyDescription', range)
              : t('git.changes.emptyDescription', { sha: short })
          }
          data-changes-state={kind}
        />
      );
    case 'unavailable': {
      const cause = sourceUnavailableCause(error);
      const description = isReplacedRepository(error)
        ? t('unreadable.replaced.description')
        : cause === 'git-off'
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
