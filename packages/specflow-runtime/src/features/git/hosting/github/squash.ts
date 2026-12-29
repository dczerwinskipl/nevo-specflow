import { ENGINE_EMAIL } from '@nevo/specflow-engine';

import type { HostingRequest } from '../port';
import { squashBody, squashTitle, type CommitPerson } from '../squash-text';
import { SquashedAnswerSchema, type DetailsAnswer, type SquashCommits } from './answers';
import { askGitHub } from './client';
import { SQUASHED_QUERY } from './queries';

/** A thousand commits since the last merge; GitHub has to squash more by itself. */
const PAGES_MAX = 10;

/**
 * The body of the commit a squash of the pull request in `answer` makes; `undefined` where it is not
 * squashed or when not all of its commits could be read, because somebody's name could then be missing.
 */
export async function squashBodyOf(
  request: HostingRequest,
  repository: { readonly owner: string; readonly name: string },
  { about, repository: answer }: DetailsAnswer,
  now: () => number,
): Promise<string | undefined> {
  const pull = answer?.pullRequest;
  if (pull?.state !== 'OPEN' || pull.isMergeQueueEnabled || !about?.squashMergeAllowed) {
    return undefined;
  }

  const { number, title, body, author, baseRefName } = pull;
  const merged = new Set(
    (answer?.merged?.nodes ?? []).flatMap((earlier) =>
      earlier && !earlier.isCrossRepository && earlier.baseRefName === baseRefName
        ? [earlier.headRefOid]
        : [],
    ),
  );
  const commits: Commits[number][] = [];
  let page = pull.squashed;
  for (let pages = 1; page?.nodes && !page.nodes.includes(null); pages += 1) {
    const nodes = page.nodes.flatMap((node) => (node ? [node] : []));
    commits.unshift(...nodes);
    const { hasPreviousPage, startCursor } = page.pageInfo;
    // What is before a merged commit does not count.
    if (!hasPreviousPage || nodes.some(({ commit }) => merged.has(commit.oid))) {
      return squashBody({
        title: squashTitle({ title, reference: `#${String(number)}` }),
        description: body ?? '',
        coAuthors: coAuthorsOf(commits, merged, author?.login),
      });
    }

    if (!startCursor || pages === PAGES_MAX) {
      return undefined;
    }

    const next = await askGitHub(
      request,
      SQUASHED_QUERY,
      { ...repository, number, before: startCursor },
      SquashedAnswerSchema,
      now,
    );
    page = next.ok ? next.value.data.repository?.pullRequest?.squashed : undefined;
  }

  return undefined;
}

export type Commits = readonly NonNullable<NonNullable<SquashCommits['nodes']>[number]>[];

/**
 * The authors and co-authors of the commits a squash brings, oldest first. `merged` are the newest
 * commits of the branch's merged pull requests: what they and the commits before them did is on the
 * base branch, with its authors, and GitHub's own text names them again with every squash. GitHub makes
 * `author`, who opened the pull request, the author of the commit.
 */
export function coAuthorsOf(
  commits: Commits,
  merged: ReadonlySet<string>,
  author: string | undefined,
): readonly CommitPerson[] {
  const parents = new Map(
    commits.map(({ commit }) => [
      commit.oid,
      (commit.parents.nodes ?? []).flatMap((parent) => (parent ? [parent.oid] : [])),
    ]),
  );
  const earlier = new Set<string>();
  const open = [...merged];
  for (let oid = open.pop(); oid !== undefined; oid = open.pop()) {
    if (!earlier.has(oid)) {
      earlier.add(oid);
      open.push(...(parents.get(oid) ?? []));
    }
  }

  return commits
    .filter(({ commit }) => !earlier.has(commit.oid))
    .flatMap(({ commit }) => commit.authors.nodes ?? [])
    .flatMap((person) =>
      person?.email &&
      person.email.toLowerCase() !== ENGINE_EMAIL &&
      (author === undefined || person.user?.login.toLowerCase() !== author.toLowerCase())
        ? [{ name: person.name ?? '', email: person.email }]
        : [],
    );
}
