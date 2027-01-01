import type { SpecFlowEngine } from '../../application';
import { isShallow } from '../../version-control/git/fixed-answers';
import { remoteBranchRef } from '../../version-control/git/refs';
import { enabledGitPolicy, projectRemote } from '../branch-remote/fetch';
import { gitRead, isObjectId } from '../branch-update';
import { readCommitGraph, type CommitGraph } from './commit-graph';
import { REPOSITORY_BRANCHES_MAX } from './read';
import { readRepositoryRefs } from './refs';

/** The branches of `readProjectRepository` with their commits, and nothing else of them. */
export interface ProjectBranchHeads {
  /**
   * `head`: of the remote's branch as of the last fetch, because the host merges there and the local one
   * can be behind it or have commits of its own; of the local one when the remote has none.
   */
  readonly integration?: { readonly branch: string; readonly head?: string };
  readonly branches: readonly { readonly name: string; readonly head: string }[];
}

export async function readProjectBranchHeads(engine: SpecFlowEngine): Promise<ProjectBranchHeads> {
  const policy = await enabledGitPolicy(engine);
  const [remote, { branches, published }] = await Promise.all([
    projectRemote(engine, policy, { coalesce: true }),
    readRepositoryRefs(engine.context.project.homeRoot),
  ]);
  const branch = policy.integrationTargetBranch;
  const head =
    branch === undefined
      ? undefined
      : ((remote && published.get(remoteBranchRef(remote.name, branch))) ??
        branches.find(({ name }) => name === branch)?.head);

  return {
    ...(branch !== undefined
      ? { integration: { branch, ...(head !== undefined ? { head } : {}) } }
      : {}),
    branches: branches.slice(0, REPOSITORY_BRANCHES_MAX).map(({ name, head }) => ({ name, head })),
  };
}

/** Whether the history of `head` holds `commit`. */
export interface ContainmentQuestion {
  readonly commit: string;
  readonly head: string;
}

/**
 * `unknown`: one of the two is not in this repository, or a part of the history that could tell is
 * missing or was not read.
 */
export type Containment = 'contained' | 'not-contained' | 'unknown';

/**
 * Answers all questions, in their order, with at most three Git processes. `shared` is a commit most
 * of the history is in: what it holds is read only for a question about a commit it holds, and never to
 * tell whether `shared` itself holds one.
 */
export async function readContainment(
  engine: SpecFlowEngine,
  questions: readonly ContainmentQuestion[],
  shared?: string,
  max?: number,
): Promise<readonly Containment[]> {
  const root = engine.context.project.homeRoot;
  const open = questions.filter(({ commit, head }) => commit !== head);
  const present = await presentCommits(
    root,
    open.flatMap(({ commit, head }) => [commit, head]),
  );
  const readable = open.filter(({ commit, head }) => present.has(commit) && present.has(head));
  const answered = new Set(readable);
  const own = await readCommitGraph(
    root,
    readable.flatMap(({ commit, head }) => [commit, head]),
    shared === undefined ? [] : [shared],
    max,
  );
  // No path to a commit that `shared` does not hold leads through one that it holds.
  const old = readable.filter(({ commit, head }) => !own.commits.has(commit) && head !== shared);
  const [whole, isCut] = await Promise.all([
    readCommitGraph(
      root,
      old.map(({ head }) => head),
      [],
      max,
    ),
    isShallow(root),
  ]);

  return questions.map((question) => {
    const { commit, head } = question;
    if (commit === head) {
      return 'contained';
    }

    if (!answered.has(question)) {
      return 'unknown';
    }

    if (own.commits.has(commit)) {
      const answer = head === shared ? 'not-contained' : contains(own, head, commit);

      // The missing part of a shallow history can hold it, unless `commit` itself comes after `head`.
      return answer === 'not-contained' && isCut && contains(own, commit, head) !== 'contained'
        ? 'unknown'
        : answer;
    }

    // Git listed everything `shared` does not hold, and this commit is not among it.
    return head === shared
      ? own.partial
        ? 'unknown'
        : 'contained'
      : contains(whole, head, commit, isCut);
  });
}

async function presentCommits(
  root: string,
  commits: readonly string[],
): Promise<ReadonlySet<string>> {
  const asked = [...new Set(commits)].filter(isObjectId);
  if (asked.length === 0) {
    return new Set();
  }

  const answer = await gitRead(root, ['cat-file', '--batch-check=%(objectname) %(objecttype)'], {
    stdin: asked.join('\n') + '\n',
  });

  return new Set(
    answer.split('\n').flatMap((line) => {
      const [commit = '', type] = line.split(' ');

      return type === 'commit' ? [commit] : [];
    }),
  );
}

/** `isCut`: more commits are missing than the graph itself knows of. */
function contains(
  { commits, partial }: CommitGraph,
  head: string,
  commit: string,
  isCut = false,
): Containment {
  // The nearest ones first, and a set visits what is added to it meanwhile: along the first parents the
  // walk would go through all of an old history before it looks at what a merge brought.
  const reached = new Set([head]);
  for (const at of reached) {
    if (at === commit) {
      return 'contained';
    }

    for (const parent of commits.get(at)?.parents ?? []) {
      reached.add(parent);
    }
  }

  return partial || isCut ? 'unknown' : 'not-contained';
}
