import { Button } from '@nevo/ui';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { HostingProvider } from '@nevo/specflow-contracts/specs';
import { useTranslation } from 'react-i18next';
import { useAppServices } from '../../../app/useAppServices';
import { branchUpdateKeys } from '../branch-update/queries';
import { readChangeRequestsAgain } from '../read-model';
import { useRemoteState } from '../remote/queries';
import { createsAfter } from './changeRequestView';
import { StatusLine } from './merge/StatusLine';
import type { AfterMerge } from './useCiPage';

/**
 * Fetches once when the branch needs the merge and the last fetch does not have it: a pull request
 * can be merged on the host's page. Then the answers of the Runtime are read again.
 */
function useFetchOfMerge(specId: string, needed: boolean): boolean {
  const { branchRemoteApi } = useAppServices();
  const queryClient = useQueryClient();
  const { isFetching } = useQuery({
    queryKey: ['git', 'fetch-of-merge', specId],
    queryFn: async () => {
      const answer = await branchRemoteApi.fetch({});
      await Promise.all([
        readChangeRequestsAgain(queryClient, specId),
        queryClient.invalidateQueries({ queryKey: branchUpdateKeys.all(specId) }),
      ]);

      return answer;
    },
    enabled: needed,
    retry: false,
    staleTime: 60_000,
  });

  return isFetching;
}

/** What is next after the merge: bring it into the branch, or the next pull request. */
export function NextAfterMerge({
  specId,
  provider,
  next: { create, behind = 0, base },
  onUpdateBranch,
  onCreate,
  onOpenRepository,
}: {
  readonly specId: string;
  readonly provider: HostingProvider;
  readonly next: AfterMerge;
  readonly onUpdateBranch: () => void;
  readonly onCreate: () => void;
  readonly onOpenRepository: () => void;
}) {
  const { t } = useTranslation();
  const remote = useRemoteState(specId)?.remote.name ?? 'origin';
  const updateFirst = create === 'update-first';
  const fetching = useFetchOfMerge(specId, updateFirst && behind === 0);

  function line() {
    if (create === 'available') {
      return (
        <StatusLine
          tone="info"
          title={t('git.changeRequests.next.newWork')}
          end={
            <Button variant="secondary" onClick={onCreate}>
              {t(`git.changeRequests.create.action.${provider.term}`)}
            </Button>
          }
        />
      );
    }

    if (createsAfter(create) === 'pull-first') {
      return (
        <StatusLine
          tone="info"
          title={t('git.changeRequests.next.pullFirst', { remote })}
          end={
            <Button variant="secondary" onClick={onOpenRepository}>
              {t('git.repository.openRepository')}
            </Button>
          }
        />
      );
    }

    if (fetching) {
      return <StatusLine tone="busy" title={t('git.remote.fetching', { remote })} />;
    }

    return behind > 0 || updateFirst ? (
      <StatusLine
        tone="info"
        title={
          behind > 0
            ? t('git.changeRequests.next.behind', { count: behind, base })
            : t('git.changeRequests.next.withoutMerge', { base })
        }
        end={
          <Button variant="secondary" onClick={onUpdateBranch}>
            {t('git.branchUpdate.update')}
          </Button>
        }
      />
    ) : null;
  }

  const shown = line();

  return shown ? (
    <div className="mt-4" data-next-after-merge={create ?? 'unknown'}>
      {shown}
    </div>
  ) : null;
}
