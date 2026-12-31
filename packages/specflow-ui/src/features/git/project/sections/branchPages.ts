import type { BranchEntry } from '../model/branchWork';

/** The Branch page of a Specification. */
export const pageOfSpecification = (specId: string) =>
  ({
    to: '/specs/$specId/repository',
    params: { specId },
    search: { collection: 'current' },
  }) as const;

export const pageOfName = (name: string) =>
  ({ to: '/repository/branches/$', params: { _splat: name } }) as const;

/** The one page of a branch: of its active Specification, else of the branch by its name. */
export const pageOfBranch = ({ branch, specId }: Pick<BranchEntry, 'branch' | 'specId'>) =>
  specId === undefined ? pageOfName(branch.name) : pageOfSpecification(specId);
