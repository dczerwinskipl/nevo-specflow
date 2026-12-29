import { ENGINE_EMAIL } from '@nevo/specflow-engine';

import type { HostedSquashMessage, HostingRequest, HostingResult } from '../port';
import { squashBody, squashTitle, type CommitPerson } from '../squash-text';
import { SquashAnswerSchema, type SquashCommits } from './answers';
import { askGitHub, withoutPullRequest } from './client';
import { SQUASH_QUERY } from './queries';

/** GitHub gives the newest 250 commits of a pull request and then says that there are no others. */
const COMMITS_MAX = 250;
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
  const pages: [SquashCommits, ...SquashCommits[]] = [pull.commits];
  let isReadToTheEnd = true;
  let retryAt: number | undefined;
  // Also after a merged commit was found: a branch that was merged in later can bring older ones.
  while (isReadToTheEnd && pages[0].pageInfo.hasPreviousPage) {
    const before = pages[0].pageInfo.startCursor;
    const next = before && pages.length < PAGES_MAX ? await ask(before) : undefined;
    const page = next?.ok ? next.value.data.repository?.pullRequest?.commits : undefined;
    // One that begins where the last one began was not read before it.
    if (page && page.pageInfo.startCursor !== before) {
      pages.unshift(page);
    } else {
      isReadToTheEnd = false;
      retryAt = next?.ok === false ? next.failure.retryAt : undefined;
    }
  }

  const nodes = pages.flatMap((page) => page.nodes ?? [null]);
  const commits = nodes.flatMap((node) => (node ? [node] : []));
  const isWhole =
    isReadToTheEnd &&
    !nodes.includes(null) &&
    commits.every(({ commit }) => !(commit.authors.nodes ?? [null]).includes(null));
  const count = new Set(commits.map(({ commit }) => commit.oid)).size;
  // With a merged commit among all that GitHub gives, the ones past its limit are taken for merged too.
  // That is wrong for a branch with older commits that was merged in after it. A failed read is not that case.
  const hasAllCommits =
    isWhole &&
    (count >= pull.commits.totalCount ||
      (count >= COMMITS_MAX && commits.some(({ commit }) => merged.has(commit.oid))));
  const commitTitle = squashTitle({ title: pull.title, reference: `#${String(number)}` });
  const { commitBody, hasAllCoAuthors } = squashBody({
    title: commitTitle,
    description: pull.body ?? '',
    coAuthors: coAuthorsOf(commits, merged, pull.author?.login),
  });

  return {
    ok: true,
    value: {
      headCommit: pull.headRefOid,
      commitTitle,
      commitBody,
      ...(hasAllCommits && hasAllCoAuthors ? {} : { authorsIncomplete: true }),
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
