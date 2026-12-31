import type { ReactNode } from 'react';
import { EmptyState, InlineNote } from '@nevo/ui';
import { useTranslation } from 'react-i18next';
import { isApiError } from '../../../api';
import { TextAction } from '../../../shared/actions';
import { branchUpdateRefusalText } from '../branch-update/api';
import { SectionsLoading } from '../repository';
import type { ProjectRepositoryState, ShownRepository } from './useProjectRepository';

/** What stands in place of the page until Git answered, and when it does not. */
export function OnceRead({
  state,
  children,
}: {
  readonly state: ProjectRepositoryState;
  readonly children: (page: ShownRepository) => ReactNode;
}) {
  const { t } = useTranslation();
  const { git } = state;
  if (isApiError(git.error) && git.error.kind === 'forbidden') {
    return (
      <EmptyState
        variant="pane"
        icon="ban"
        title={t('specification.resourceAccessDeniedTitle')}
        description={t('specification.resourceAccessDeniedDescription')}
      />
    );
  }

  if (git.data) {
    return children({ ...state, repository: git.data });
  }

  return git.isError ? (
    <InlineNote
      announce="alert"
      tone="attention"
      actions={
        <TextAction disabled={git.isFetching} onClick={() => void git.refetch()}>
          {t('common.refresh')}
        </TextAction>
      }
    >
      {branchUpdateRefusalText(git.error, t) ?? t('git.page.unread')}
    </InlineNote>
  ) : (
    <SectionsLoading />
  );
}
