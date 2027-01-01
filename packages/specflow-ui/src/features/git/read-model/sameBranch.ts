import type { CheckoutGitState } from '@nevo/specflow-contracts/documents';
import type { BranchRemoteState } from '@nevo/specflow-contracts/specs';
import type { QueryClient } from '@tanstack/react-query';
import { isNamed, refKey, type BranchRef } from './branchRef';
import { branchUpdateKeys, checkoutGitKey } from './keys';

/** The branch of a Specification, as any read of it says; `undefined`: nobody has read it here. */
function branchOf(client: QueryClient, specId: string): string | undefined {
  const remote = client.getQueryData<BranchRemoteState>(branchUpdateKeys.remote(specId));
  const checkout = client.getQueryData<CheckoutGitState>(checkoutGitKey(specId));

  return (
    (remote?.remote ? remote.branch?.name : undefined) ??
    (checkout?.git === 'on' ? checkout.branch : undefined)
  );
}

/** The Specifications a page has read the branch of. */
function readSpecifications(client: QueryClient): ReadonlySet<string> {
  const keys = [checkoutGitKey(''), branchUpdateKeys.all('')].flatMap((key) =>
    client.getQueryCache().findAll({ queryKey: key.slice(0, -1) }),
  );

  return new Set(
    keys
      .map(({ queryKey }) => queryKey[2])
      // A key of a named branch is not the id of a Specification.
      .filter((key) => typeof key === 'string' && !key.startsWith('{')) as string[],
  );
}

/**
 * Every way this tab has read the branch of `ref`, `ref` first. A branch can be opened by its name and
 * by its Specification, and each has reads of its own: what changes the branch makes both of them old.
 */
export function sameBranch(client: QueryClient, ref: BranchRef): readonly BranchRef[] {
  const branch = isNamed(ref) ? ref.branch : branchOf(client, ref);
  if (branch === undefined) {
    return [ref];
  }

  const specifications = [...readSpecifications(client)].filter(
    (specId) => branchOf(client, specId) === branch,
  );
  const others = [{ branch }, ...specifications].filter((one) => refKey(one) !== refKey(ref));

  return [ref, ...others];
}
