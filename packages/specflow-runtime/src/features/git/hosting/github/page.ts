import type { AnswerErrors, ChecksPage, PullRequest } from './answers';

type ErrorPath = readonly (string | number)[];

/** Whether `path` leads to the part of the answer at `place`, into it or to something around it. */
export const concerns = (path: ErrorPath, place: ErrorPath): boolean =>
  place.every((part, index) => index >= path.length || path[index] === part);

/**
 * Whether an error at `path` left out checks or the rules that require them. An error at
 * `branchProtectionRule` does not count: only administrators may read it, and `refUpdateRule` says the
 * same to the others.
 */
function hidesChecks(path: ErrorPath): boolean {
  return (
    path.at(-1) === 'baseRef' ||
    ['commits', 'rules', 'refUpdateRule'].some((part) => path.includes(part))
  );
}

/** The checks an answer has for one commit; `next`: there are more of them. */
export type CommitChecks =
  | 'unreadable'
  | {
      readonly commit: string | undefined;
      readonly nodes: ChecksPage['nodes'];
      readonly next?: string;
    };

type Commit = NonNullable<NonNullable<PullRequest['commits']['nodes']>[number]>['commit'];

/** `unreadable` when GitHub left out any of them: a result without it could be a false "passed". */
export function checksPageOf(commit: Commit | undefined): CommitChecks {
  const contexts = commit?.statusCheckRollup?.contexts;
  const { hasNextPage = false, endCursor } = contexts?.pageInfo ?? {};
  if (contexts?.nodes.includes(null) || (hasNextPage && !endCursor)) {
    return 'unreadable';
  }

  return {
    commit: commit?.oid,
    nodes: contexts?.nodes ?? [],
    ...(hasNextPage && endCursor ? { next: endCursor } : {}),
  };
}

/**
 * The checks an answer has for the newest commit of the pull request at `place`. `unreadable` also
 * when GitHub left out which of them are required.
 */
export function pageOf(
  pull: Pick<PullRequest, 'commits'>,
  errors: AnswerErrors,
  place: ErrorPath,
): CommitChecks {
  const newest = pull.commits.nodes?.[0];
  const hidden = errors.some(({ path }) => concerns(path ?? [], place) && hidesChecks(path ?? []));

  return newest === null || hidden ? 'unreadable' : checksPageOf(newest?.commit);
}
