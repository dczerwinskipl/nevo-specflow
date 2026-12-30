import { useEffect, useRef } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { branchUpdateKeys } from '../../read-model';
import type { RepositoryReads } from '../model/model';

/**
 * A comparison that could not say what was merged, because the host was not read yet, is read once
 * more when the host has answered. Once for each two commits: the list of pull requests is read
 * again while checks run, and a comparison takes seconds of Git's time. For several readers on one
 * screen it is one read.
 */
export function useComparisonWithHost({ specId, comparison, requests }: RepositoryReads): void {
  const client = useQueryClient();
  const asked = useRef<string | undefined>(undefined);
  const { head, tip, integration } = comparison ?? {};
  const isWaiting = integration?.state === 'unknown' && integration.reason === 'host-unread';
  const isAnswered =
    requests?.status === 'available' && !requests.failure && requests.readAt !== undefined;
  const key = isWaiting && isAnswered ? `${head ?? ''}/${tip ?? ''}` : undefined;
  useEffect(() => {
    if (key !== undefined && head && tip && asked.current !== key) {
      asked.current = key;
      void client.invalidateQueries(
        { queryKey: branchUpdateKeys.comparison(specId, head, tip) },
        { cancelRefetch: false },
      );
    }
  }, [client, specId, key, head, tip]);
}
