import type { SpecFlowEngine } from '../../application';
import { remoteBranchRef } from '../../version-control/git/refs';
import { enabledGitPolicy, projectRemote } from '../branch-remote/fetch';
import { gitRead, isObjectId } from '../branch-update';
import { readCommitGraph, type CommitGraph } from './commit-graph';
import { REPOSITORY_BRANCHES_MAX } from './read';
import { readRepositoryRefs } from './refs';

/** The branches of `readProjectRepository` with their commits, and nothing else of them. */
export interface ProjectBranchHeads {
  /** `head`: of the remote's branch as of the last fetch, else of the local one. */
  readonly integration?: { readonly branch: string; readonly head?: string };
  readonly branches: readonly { readonly name: string; readonly head: string }[];
}

export async function readProjectBranchHeads(engine: SpecFlowEngine): Promise<ProjectBranchHeads> {
  const policy = await enabledGitPolicy(engine);
  const [remote, { branches, published }] = await Promise.all([
    projectRemote(engine, policy),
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

/** `unknown`: one of the two is not in this repository, or its history was not read to the end. */
export type Containment = 'contained' | 'not-contained' | 'unknown';

/**
 * Answers all questions, in their order, with at most three Git processes. `shared` is a commit most
 * of the history is in: what it holds is read only for a question about a commit it holds.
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
  const old = readable.filter(({ commit }) => !own.commits.has(commit));
  const whole = await readCommitGraph(
    root,
    old.map(({ head }) => head),
    [],
    max,
  );

  return questions.map((question) => {
    const { commit, head } = question;
    if (commit === head) {
      return 'contained';
    }

    return answered.has(question)
      ? contains(own.commits.has(commit) ? own : whole, head, commit)
      : 'unknown';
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

function contains({ commits, partial }: CommitGraph, head: string, commit: string): Containment {
  const seen = new Set<string>();
  const next = [head];
  for (let at = next.pop(); at !== undefined; at = next.pop()) {
    if (at === commit) {
      return 'contained';
    }

    if (!seen.has(at)) {
      seen.add(at);
      next.push(...(commits.get(at)?.parents ?? []));
    }
  }

  return partial ? 'unknown' : 'not-contained';
}
