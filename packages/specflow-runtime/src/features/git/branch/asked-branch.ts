import { BranchUpdateError } from '@nevo/specflow-engine';

/** What the description of each route that writes for a branch by its name says of the name. */
export const NAMED_BRANCH =
  ' `branch` is the raw name of a local branch: 400 `BRANCH_UPDATE_INVALID` when Git gives no branch such a name, 404 `BRANCH_UPDATE_NOT_FOUND` when there is none (any more), 422 `BRANCH_UPDATE_UNAVAILABLE` when it only stands for another branch, and 422 `BRANCH_UPDATE_GIT_OFF` with Git off.';

/** The same for a route that writes to the branch itself, or proposes it. */
export const WRITTEN_BRANCH =
  NAMED_BRANCH +
  ' SpecFlow does not write to the integration branch (`on-integration-branch`), a protected one (`branch-protected`), one with a name it does not take (`branch-name-refused`) and one of an active Specification, also one that only the commits of the branch show, or of a closed one whose Close has still something to do (`specification-branch`; `specifications-unknown` when that cannot be told).';

/** The body has the branch the user saw, as for a Specification: here it is the one of the query too. */
export function assertAskedBranch(
  { branch }: { readonly branch: string },
  body: { readonly branch: string },
): void {
  if (body.branch !== branch) {
    throw new BranchUpdateError(
      'BRANCH_UPDATE_INVALID',
      'The request names two different branches.',
    );
  }
}
