import type { BranchCommit } from '../../branch-update/api';

/**
 * Where a list of commits begins: the first parent, followed from the newest one, that is not in the
 * list. The changes of all of them together are the ones from there to the newest. It needs the whole
 * list; `undefined` for an empty one and for one that begins with the repository.
 */
export function baseOfCommits(
  commits: readonly Pick<BranchCommit, 'sha' | 'parents'>[],
): string | undefined {
  const parents = new Map(commits.map((commit) => [commit.sha, commit.parents[0]]));
  let at = commits[0]?.sha;
  // Each step leaves the list or takes one of it; a list never holds a commit twice.
  for (let step = 0; at !== undefined && step <= commits.length; step += 1) {
    if (!parents.has(at)) {
      return at;
    }

    at = parents.get(at);
  }

  return undefined;
}
