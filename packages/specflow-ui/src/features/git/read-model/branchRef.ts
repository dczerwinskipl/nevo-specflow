import type { RepositoryBranchQuery } from '@nevo/specflow-contracts/specs';

/** A branch of the repository by its raw name, whoever made it. */
export type NamedBranch = RepositoryBranchQuery;

/**
 * Whose branch it is: a Specification's, by the id of the Specification, or one by its name. What only
 * a Specification has (commits of files, updates, Close, Sessions, Tasks) takes a `specId: string`, so
 * it cannot be asked for a branch by its name.
 */
export type BranchRef = string | NamedBranch;

export const isNamed = (ref: BranchRef): ref is NamedBranch => typeof ref !== 'string';

/** One text for each branch, for cache keys and maps. No Specification id begins with a brace. */
export const refKey = (ref: BranchRef): string =>
  typeof ref === 'string' ? ref : JSON.stringify({ branch: ref.branch });

/** Whose branch it is, in an object that is kept or compared: `{ specId }` or `{ branch }`. */
export type OfBranch =
  | { readonly specId: string; readonly branch?: never }
  | { readonly branch: string; readonly specId?: never };

export const ofBranch = (ref: BranchRef): OfBranch =>
  typeof ref === 'string' ? { specId: ref } : { branch: ref.branch };

export const refOf = (of: OfBranch): BranchRef =>
  of.branch === undefined ? of.specId : { branch: of.branch };

/** The groups of routes of a Specification's branch, and where the same ones of a named one are. */
const GROUPS = {
  git: '',
  branch: '',
  'branch-update': '/update',
  'change-requests': '/change-requests',
} as const;

/**
 * The path of a read of the branch, or of a command on it. The name goes in the query, because
 * it can hold slashes and be longer than a path parameter may be. `query`: parts that are encoded
 * already.
 */
export function branchPath(
  ref: BranchRef,
  group: keyof typeof GROUPS,
  path = '',
  query: readonly string[] = [],
): string {
  const [base, parts] =
    typeof ref === 'string'
      ? [`/api/specs/${encodeURIComponent(ref)}/${group}`, query]
      : [
          `/api/repository/branch${GROUPS[group]}`,
          [`branch=${encodeURIComponent(ref.branch)}`, ...query],
        ];

  return base + path + (parts.length > 0 ? `?${parts.join('&')}` : '');
}
