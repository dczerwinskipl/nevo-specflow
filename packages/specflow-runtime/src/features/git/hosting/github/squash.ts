import { ENGINE_EMAIL } from '@nevo/specflow-engine';

import type { HostedSquashMessage, HostingRequest, HostingResult } from '../port';
import { squashBody, squashTitle, type CommitPerson } from '../squash-text';
import { SquashAnswerSchema, type SquashCommits } from './answers';
import { askGitHub, withoutPullRequest } from './client';
import { SQUASH_QUERY } from './queries';

/** GitHub gives the newest 250 commits of a pull request and then says that there are no others. */
const PAGES_MAX = 3;

/**
 * The text of the commit a squash of the pull request makes. Commits that GitHub does not give never
 * stop it, as they do not stop the merge at GitHub: the text then has the co-authors of the others.
 */
export async function readSquashMessage(
  request: HostingRequest,
  repository: { readonly owner: string; readonly name: string },
  number: number,
  branch: string,
  now: () => number,
): Promise<HostingResult<HostedSquashMessage | undefined>> {
  const ask = (before: string | null) =>
    askGitHub(
      request,
      SQUASH_QUERY,
      { ...repository, number, branch, before },
      SquashAnswerSchema,
      now,
    );
  const answer = await ask(null);
  if (!answer.ok) {
    return answer;
  }

  const found = answer.value.data.repository;
  if (!found) {
    return { ok: false, failure: { kind: 'not-found' } };
  }

  const pull = found.pullRequest;
  if (!pull) {
    return withoutPullRequest(answer.value.errors);
  }

  if (pull.isCrossRepository || pull.headRefName !== branch) {
    return { ok: true, value: undefined };
  }

  const merged = new Set(
    (found.merged?.nodes ?? []).flatMap((earlier) =>
      earlier && !earlier.isCrossRepository && earlier.baseRefName === pull.baseRefName
        ? [earlier.headRefOid]
        : [],
    ),
  );
  const pages: NonNullable<SquashCommits['nodes']>[] = [pull.commits.nodes ?? []];
  let previous: SquashCommits['pageInfo'] | undefined = pull.commits.pageInfo;
  let retryAt: number | undefined;
  // Also after a merged commit was found: a branch that was merged in later can bring older ones.
  while (previous?.hasPreviousPage && previous.startCursor && pages.length < PAGES_MAX) {
    const next = await ask(previous.startCursor);
    const commits = next.ok ? next.value.data.repository?.pullRequest?.commits : undefined;
    retryAt = next.ok ? undefined : next.failure.retryAt;
    pages.unshift(commits?.nodes ?? []);
    previous = commits?.pageInfo;
  }

  const nodes = pages.flat();
  const commits = nodes.flatMap((node) => (node ? [node] : []));
  // Where a merged commit was found, the ones GitHub does not give are taken for merged too. That is
  // wrong only for a branch with older commits that was merged in after it.
  const isComplete =
    commits.length === nodes.length &&
    (commits.length >= pull.commits.totalCount ||
      commits.some(({ commit }) => merged.has(commit.oid)));
  const commitTitle = squashTitle({ title: pull.title, reference: `#${String(number)}` });

  return {
    ok: true,
    value: {
      headCommit: pull.headRefOid,
      commitTitle,
      commitBody: squashBody({
        title: commitTitle,
        description: pull.body ?? '',
        coAuthors: coAuthorsOf(commits, merged, pull.author?.login),
      }),
      ...(isComplete ? {} : { authorsIncomplete: true }),
    },
    ...(retryAt !== undefined ? { retryAt } : {}),
  };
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
      (author === undefined || loginOf(person.user?.login) !== loginOf(author))
        ? [{ name: person.name ?? '', email: person.email }]
        : [],
    );
}

/** GitHub calls an app `dependabot` in one place and `dependabot[bot]` in another. */
const loginOf = (login: string | undefined) => login?.toLowerCase().replace(/\[bot\]$/u, '');
