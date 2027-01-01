import type { ReactNode } from 'react';
import { InlineNote, Spinner } from '@nevo/ui';
import { useTranslation } from 'react-i18next';
import { TextAction } from '../../../../shared/actions';
import { useNow } from '../../../../shared/operations/panel/relativeTime';
import { HostNotice } from '../../change-requests/HostNotice';
import { moment } from '../../change-requests/changeRequestView';
import { Note, toBranch, useFocusPassedOn } from '../../repository/sections/Section';
import type { BranchSummary } from '../model/branchWork';
import type { ShownRepository } from '../useProjectRepository';

/** An action that gives way to its progress: the focus stays on the page. */
export function PassingAction({ children }: { readonly children: ReactNode }) {
  const own = useFocusPassedOn(toBranch);

  return (
    <span ref={own} className="contents">
      {children}
    </span>
  );
}

const FACTS =
  'flex flex-wrap items-center gap-x-2 text-body-sm text-content-secondary pointer-coarse:text-body-md';

/** The last read of Git failed, and what the page shows is older. */
export function OldGit({ git }: Pick<ShownRepository, 'git'>) {
  const { t, i18n } = useTranslation();
  const now = useNow();
  if (!git.isError) {
    return null;
  }

  return (
    <div className={FACTS} role="alert">
      <span>
        {t('git.page.notRead', {
          time: moment(new Date(git.dataUpdatedAt).toISOString(), now, i18n.language),
        })}
      </span>
      {git.isFetching ? (
        <span className="flex items-center gap-1.5" role="status">
          <Spinner size="sm" />
          {t('git.page.reading')}
        </span>
      ) : (
        <PassingAction>
          <TextAction onClick={() => void git.refetch()}>{t('common.refresh')}</TextAction>
        </PassingAction>
      )}
    </div>
  );
}

/**
 * On a page without the pull requests: that what the host said is old. How to sign in for the first time
 * stands with the pull requests, which it would show.
 */
export function HostSilence({ host }: Pick<ShownRepository, 'host'>): ReactNode {
  const { data } = host;

  return data?.status === 'available' &&
    data.failure &&
    (data.readAt !== undefined || !data.failure.signIn) ? (
    <HostNotice
      failure={data.failure}
      provider={data.provider}
      readAt={data.readAt}
      onRefresh={() => void host.refetch()}
      refreshing={host.isFetching}
    />
  ) : null;
}

/** That commits which count as only here may have been merged, whatever the reason it is not known. */
function MergesNote({
  page: { repository, host },
  summary: { waiting, mayBeMerged },
}: BranchNotesProps) {
  const { t, i18n } = useTranslation();
  const now = useNow();
  const branch = repository.integration?.branch;
  if (branch === undefined || waiting.length === 0) {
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
  const text = mayBeMerged
    ? t('git.project.branches.mayBeMerged', { branch })
    : t('git.project.branches.unchecked', { branch });
  // Read on its own, so only this line offers to read it again; else what stands above does.
  if (data?.status === 'available' && !data.failure && data.merges.failure) {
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
          text,
          ...(readAt ? [t('git.page.dataFrom', { time: moment(readAt, now, i18n.language) })] : []),
        ].join(' ')}
      </InlineNote>
    );
  }

  return mayBeMerged ? <Note>{text}</Note> : null;
}

interface BranchNotesProps {
  readonly page: ShownRepository;
  readonly summary: BranchSummary;
}

/** What a list of the project's branches does not know, the same above each of them. */
export function BranchNotes(props: BranchNotesProps) {
  const { t } = useTranslation();

  return (
    <>
      <MergesNote {...props} />
      {props.page.repository.specificationsUnknown ? (
        <Note>{t('git.project.branches.specificationsUnknown')}</Note>
      ) : null}
    </>
  );
}
