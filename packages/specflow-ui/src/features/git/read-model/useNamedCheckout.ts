import { useQuery } from '@tanstack/react-query';
import type { RepositoryBranchWorktree } from '@nevo/specflow-contracts/specs';
import { isApiError } from '../../../api';
import { useAppServices } from '../../../app/useAppServices';
import type { NamedBranch } from './branchRef';
import { followNamedCheckout } from './followCheckout';
import { checkoutGitKey } from './keys';
import { useAwaitedRead } from './ownOperation';
import { CHECKOUT_REFRESH_MS, useKnownError } from './useCheckoutGitState';

/** Where a branch by its name is checked out, read as often as a Specification's checkout. */
export function useNamedCheckout(ref: NamedBranch) {
  const { projectRepositoryApi } = useAppServices();
  const query = useQuery({
    queryKey: checkoutGitKey(ref),
    queryFn: async ({ signal, client }) => {
      const before = client.getQueryData<RepositoryBranchWorktree>(checkoutGitKey(ref));
      const checkout = await projectRepositoryApi.checkout(ref, signal);
      followNamedCheckout(client, ref, before, checkout);

      return checkout;
    },
    retry: false,
    refetchInterval: CHECKOUT_REFRESH_MS,
    refetchOnWindowFocus: 'always',
  });

  const error = useKnownError(query);

  return {
    ...query,
    /** Read before the page's last operation ended. */
    isAwaited: useAwaitedRead(ref, checkoutGitKey(ref))?.holds === true,
    /** The last read failed: `data` can be of before. */
    isFailed: error !== null,
    /** There is no branch of this name, or Git gives none such a name. */
    isUnknown: isApiError(error) && (error.status === 404 || error.status === 400),
  };
}
