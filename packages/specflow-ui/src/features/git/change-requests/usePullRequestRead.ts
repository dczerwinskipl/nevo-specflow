import { useEffect } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { ChangeRequest } from '@nevo/specflow-contracts/specs';
import { changeRequestKeys, useChangeRequestDetails } from '../read-model';
import { isShown, mayStillCome, useMergeRun } from './merge/mergeRun';
import type { PullRequestRead } from './merge/usePullRequestMerge';

/**
 * The pull request with its checks, and how it was read: a merge that was asked for is followed until
 * it shows. `onlyForMerge`: a page that shows the list reads it only for such a merge.
 */
export function usePullRequestRead(
  specId: string,
  listed: ChangeRequest | undefined,
  { onlyForMerge = false }: { readonly onlyForMerge?: boolean } = {},
) {
  const queryClient = useQueryClient();
  // Its changes render the page, and so the interval of the read.
  const run = useMergeRun(specId, listed?.number)?.run;
  const isRead = !onlyForMerge || run !== undefined;
  const details = useChangeRequestDetails(specId, listed?.number, {
    enabled: isRead,
    awaited: (answer, at) =>
      answer?.status === 'available'
        ? mayStillCome(specId, listed?.number, answer.changeRequest, {
            at,
            failed: answer.failure && 'host',
          })
        : mayStillCome(specId, listed?.number),
  });
  const read: PullRequestRead = {
    at: Math.max(details.dataUpdatedAt, details.errorUpdatedAt),
    failed: details.isError
      ? 'specflow'
      : details.data?.status === 'available' && details.data.failure
        ? 'host'
        : undefined,
    again: async () => {
      const { data, error } = await details.refetch();

      return error
        ? { error }
        : data?.status !== 'available'
          ? {}
          : data.failure
            ? { failure: data.failure }
            : { changeRequest: data.changeRequest };
    },
  };

  // Another tab has read how the merge ended: this one reads it too, before it offers a merge again.
  const endedAt = run?.ended ?? 0;
  const shown =
    isRead && details.data?.status === 'available' ? details.data.changeRequest : undefined;
  const isBehind =
    run !== undefined && read.at > 0 && read.at < endedAt && shown && !isShown(run, shown, read);
  const { refetch: readDetails } = details;
  useEffect(() => {
    if (isBehind) {
      void readDetails();
    }
  }, [isBehind, readDetails]);

  // A merge the details show and the list does not yet: what is next comes with the list.
  const isListBehind = listed?.state === 'open' && shown !== undefined && shown.state !== 'open';
  useEffect(() => {
    if (isListBehind) {
      void queryClient.refetchQueries({ queryKey: changeRequestKeys.list(specId), exact: true });
    }
  }, [isListBehind, queryClient, specId]);

  return {
    read,
    details,
    /** As these details have it; absent until they are read. */
    shown,
  };
}
