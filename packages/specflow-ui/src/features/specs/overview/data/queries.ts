import type { SpecsCollection, SpecsOverview } from '../model';
import { queryOptions } from '@tanstack/react-query';
import type { SpecsOverviewApi } from './api';

import { hasClosingEnded, specsOverviewKeys } from '../../read-model';
import { workspaceKeys } from '../../../workspaces/read-model';

export { specsOverviewKeys };

/** Every producer of this shared catalogue key validates before data enters the cache. */
export function specsOverviewQueryOptions(api: SpecsOverviewApi, collection: SpecsCollection) {
  return queryOptions({
    queryKey: specsOverviewKeys.collection(collection),
    queryFn: async ({ client, signal }) => {
      const projection = await api.getOverview(collection, signal);
      if (projection.collection !== collection) {
        throw new Error('Specs projection scope mismatch.');
      }

      if (
        projection.items.some(
          ({ progress }) =>
            progress !== null &&
            (!Number.isSafeInteger(progress.total) ||
              progress.total < 0 ||
              !Number.isSafeInteger(progress.completed) ||
              progress.completed < 0 ||
              progress.completed > progress.total),
        )
      ) {
        throw new Error('Invalid Specs progress aggregate.');
      }

      const before = client.getQueryData<SpecsOverview>(specsOverviewKeys.collection(collection));
      if (hasClosedOne(before, projection)) {
        // This list is the one that is read; the archive got the Specification, or its worktree is gone.
        const other = collection === 'current' ? 'archive' : 'current';
        void client.invalidateQueries({ queryKey: specsOverviewKeys.collection(other) });
        void client.invalidateQueries({ queryKey: workspaceKeys.list });
      }

      return projection;
    },
  });
}

/** Whether a closing that `before` shows has ended, also when its Specification left the list. */
function hasClosedOne(before: SpecsOverview | undefined, after: SpecsOverview): boolean {
  const now = new Map(after.items.map(({ id, closing }) => [id, closing]));

  return before?.items.some(({ id, closing }) => hasClosingEnded(closing, now.get(id))) === true;
}
