import type { BranchSpecification } from '@nevo/specflow-contracts/specs';
import { BranchUpdateError, type ProjectRepository } from '@nevo/specflow-engine';

import { demoBranch, shownDemoCommits } from '../../specs';
import { missingCi } from '../hosting/merge-rule';
import type { HostedOpenChange, HostedProject } from '../hosting/port';
import type { ProjectRepositoryReads } from '../project/reads';
import { commitId, DEMO_PROJECT_BRANCHES, type DemoProjectBranch } from './project-branches';
import {
  demoLocalIntegration,
  demoProjectBranch,
  headOf,
  mergeCommitOf,
  mergedAgo,
  mergedHeadOf,
  remoteHeadOf,
} from './project-history';
import {
  allPassed,
  DEMO_REPOSITORY,
  hostedDetails,
  passed,
  type DemoCheck,
  type DemoHostedDetails,
  type DemoPullRequest,
} from './pull-requests';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

/** The project as the demo's registry of checkouts has it. */
export interface DemoProject {
  readonly integration?: string;
  readonly checkouts: readonly DemoProjectCheckout[];
}

export interface DemoProjectCheckout {
  readonly worktree: NonNullable<ProjectRepository['detached'][number]['worktree']>;
  /** Absent on a detached HEAD. */
  readonly branch?: string;
  readonly specifications: readonly BranchSpecification[];
}

export interface DemoProjectDeps {
  readonly project: () => Promise<DemoProject>;
  readonly remote: () => Pick<ProjectRepository & { readonly remote: object }, 'remote' | 'fetch'>;
  readonly now: () => number;
}

const MERGED_ELSEWHERE: ReadonlySet<string> = new Set(
  DEMO_PROJECT_BRANCHES.filter(({ merged }) => merged?.head === 'not-here').map(mergedHeadOf),
);

/** Git's side of the demo project, without a repository. */
export function createDemoProjectReads({
  project,
  remote,
  now,
}: DemoProjectDeps): ProjectRepositoryReads {
  const at = (hours: number) => new Date(now() - hours * HOUR).toISOString();

  function integrationOf({ integration: branch, checkouts }: DemoProject) {
    if (branch === undefined) {
      return undefined;
    }

    const local = demoLocalIntegration(branch);
    const commits = shownDemoCommits(local, now());
    const worktree = checkouts.find((checkout) => checkout.branch === branch)?.worktree;

    return {
      branch,
      head: local.head,
      ...(worktree ? { worktree } : {}),
      remote: { ref: `origin/${branch}`, head: local.base },
      comparison: { behind: 0, ahead: commits.length, commits },
    };
  }

  async function repository(): Promise<ProjectRepository> {
    const known = await project();
    const integration = integrationOf(known);
    const ofCheckouts = known.checkouts.flatMap(({ branch, worktree, specifications }) => {
      if (branch === undefined) {
        return [];
      }

      const isIntegration = branch === integration?.branch;
      const { head, commits } = demoBranch(branch, integration?.branch ?? branch);
      const own = isIntegration ? integration.comparison.commits[0]! : undefined;

      return [
        {
          name: branch,
          head: own?.sha ?? head,
          committedAt: own?.authoredAt ?? at(commits[0]?.age ?? 48),
          subject: own?.subject ?? commits[0]?.subject ?? 'chore: start the branch',
          notOnRemote: { count: own ? integration!.comparison.ahead : 0 },
          remoteHead: head,
          upstream: { ref: `origin/${branch}` },
          worktree,
          // As in a project: the integration branch belongs to no Specification.
          specifications: isIntegration ? [] : specifications,
        },
      ];
    });
    const taken = new Set(ofCheckouts.map(({ name }) => name));
    const entries = [
      ...ofCheckouts,
      ...DEMO_PROJECT_BRANCHES.filter(({ name }) => !taken.has(name)).map(branchOf),
    ].sort((a, b) => b.committedAt.localeCompare(a.committedAt));

    return {
      ...remote(),
      ...(integration ? { integration } : {}),
      branches: { total: entries.length, entries },
      detached: known.checkouts
        .filter(({ branch }) => branch === undefined)
        .map(({ worktree, specifications }) => ({
          worktree,
          head: commitId(worktree.name),
          committedAt: at(30),
          subject: 'wip: the queue without a lock',
          commits: { count: 4 },
          specifications,
        })),
    };
  }

  function branchOf(branch: DemoProjectBranch) {
    const { name, subject, age, unpushed, remote: state, worktree, specifications = [] } = branch;
    const remoteHead = remoteHeadOf(branch);

    return {
      name,
      // Not ASCII.
      ...(/[^\u0020-\u007e]/u.test(name) ? { nameRefused: true as const } : {}),
      head: headOf(branch),
      committedAt: at(age),
      subject,
      notOnRemote: unpushed,
      ...(remoteHead !== undefined ? { remoteHead } : {}),
      ...(state ? { upstream: { ref: `origin/${name}`, ...goneIf(state === 'deleted') } } : {}),
      ...(worktree ? { worktree: { managed: false, ...worktree, kind: 'linked' as const } } : {}),
      specifications,
    };
  }

  return {
    repository,
    async heads() {
      const { integration, branches } = await repository();

      return {
        ...(integration
          ? { integration: { branch: integration.branch, head: integration.remote!.head } }
          : {}),
        branches: branches.entries.map(({ name, head }) => ({ name, head })),
      };
    },
    async commitsMove() {
      const integration = integrationOf(await project());
      if (integration === undefined) {
        throw new BranchUpdateError('BRANCH_UPDATE_UNAVAILABLE', 'No integration branch is set.');
      }

      const { branch, head, remote: target, comparison } = integration;

      return {
        branch,
        head,
        target,
        ...comparison,
        name: 'fix/a-typing-mistake-in-the-start-page',
        // The Specification of the commit that archives one.
        activeAgain: 1,
      };
    },
    contain: (questions, integration) =>
      Promise.resolve(
        questions.map(({ commit, head }) =>
          commit === head || head === integration
            ? 'contained'
            : MERGED_ELSEWHERE.has(head)
              ? 'unknown'
              : 'not-contained',
        ),
      ),
  };
}

const goneIf = (isGone: boolean) => (isGone ? { gone: true as const } : {});

const referenceOf = (number: number, title: string) => ({
  number,
  reference: `#${number}`,
  title,
  url: `${DEMO_REPOSITORY}/pull/${number}`,
});

type Opened<T> = Omit<T, 'openedAt'> & {
  /** Minutes before now. */
  readonly opened: number;
};

const running: readonly DemoCheck[] = [
  passed('Lint', 0, 1),
  { name: 'Typecheck', state: 'running', run: { from: 0 } },
  { name: 'Unit tests', state: 'running', run: { from: 0 } },
  { name: 'Build', state: 'queued' },
];
const previewFailed: readonly DemoCheck[] = [
  ...allPassed.filter(({ state }) => state === 'passed'),
  {
    name: 'Deploy preview',
    group: 'Preview',
    state: 'failed',
    run: { from: 5, took: 1 },
    optional: true,
    notes: [{ message: 'The preview did not answer within 60 seconds.' }],
  },
];

/** Of the branches here that no active Specification has. Every state of a line about one is there. */
const OPEN = (integration: string): readonly DemoPullRequest[] => [
  {
    number: 90,
    title: 'feat: move through the list with the arrow keys',
    draft: true,
    branch: 'feature/keyboard-navigation',
    base: integration,
    state: 'open',
    opened: 25,
    ciStarted: 2,
    checks: running,
  },
  {
    number: 89,
    title: 'docs: how to write a message of an error',
    conflict: true,
    branch: 'docs/style-guide',
    base: integration,
    state: 'open',
    opened: 20 * 60,
    ciStarted: 19 * 60,
    checks: allPassed,
  },
  {
    number: 87,
    title: 'feat: no notification while the page is open',
    branch: 'feature/quiet-notifications',
    base: 'feature/platform',
    author: 'ben',
    state: 'open',
    opened: 30 * 60,
    ciStarted: 8 * 60,
    checks: previewFailed,
  },
];

/** Of branches that are not here. */
const ELSEWHERE = (
  integration: string,
): readonly Opened<Omit<HostedOpenChange, 'headCommit' | 'reference' | 'url'>>[] => [
  {
    // Of a branch with the name of one that is here.
    number: 88,
    title: 'fix: the menu on a small screen',
    draft: false,
    branch: 'release/1.4',
    fork: true,
    base: integration,
    author: 'octo-contributor',
    opened: 27 * 60,
    ci: { result: 'not-started', required: true, passed: 0, total: 4 },
    merge: 'refused',
  },
  {
    number: 86,
    title: 'chore: update the build tools',
    draft: false,
    branch: 'updates/build-tools',
    fork: false,
    base: integration,
    author: 'update-bot',
    opened: 50 * 60,
    merge: 'unknown',
  },
];

/** The pull requests of the branches here that no active Specification has. */
export const demoProjectPullRequests = (
  integration: string,
  now: number,
): readonly DemoHostedDetails[] =>
  [
    ...OPEN(integration),
    ...DEMO_PROJECT_BRANCHES.flatMap((branch) => {
      const { name, subject, merged } = branch;

      return merged ? [mergedPull(name, subject, merged, mergedAgo(branch) * 60, integration)] : [];
    }),
  ].map((pull) => {
    const branch = DEMO_PROJECT_BRANCHES.find(({ name }) => name === pull.branch)!;
    const { base, commits } = demoProjectBranch(branch.name, branch, integration);
    const isMerged = pull.state === 'merged';
    const head = isMerged ? mergedHeadOf(branch) : remoteHeadOf(branch)!;
    const at = commits.findIndex(({ sha }) => sha === head);

    return hostedDetails(
      pull,
      {
        base: at < 0 ? '' : base,
        head,
        count: at < 0 ? commits.length : commits.length - at,
        ...(isMerged ? { mergeCommit: mergeCommitOf(branch, pull.base) } : {}),
      },
      now,
    );
  });

const mergedPull = (
  branch: string,
  title: string,
  { number, base }: NonNullable<DemoProjectBranch['merged']>,
  ended: number,
  integration: string,
): DemoPullRequest => ({
  number,
  title,
  branch,
  base: base ?? integration,
  state: 'merged',
  opened: ended + 20 * 60,
  ended,
  ciStarted: ended + 30,
  checks: allPassed,
});

const openChangeOf = ({ change, checks, author }: DemoHostedDetails): HostedOpenChange => {
  const { number, reference, title, url, draft, base, branch, headCommit, openedAt, ci } = change;
  const others = ci?.result === 'passed' ? missingCi(ci, checks)?.ci : undefined;

  return {
    ...{ number, reference, title, url, draft, base, branch, headCommit, author, openedAt },
    fork: false,
    ...(ci ? { ci } : {}),
    ...(others ? { othersCi: others } : {}),
    merge: change.merge?.blockers.some(({ kind }) => kind === 'conflict')
      ? 'conflict'
      : change.merge?.state === 'ready' || change.merge?.state === 'allowed-without-ci'
        ? 'allowed'
        : 'refused',
  };
};

/** The host's side; `all`: every pull request of the branches here. */
export const demoHostedProject = (
  integration: string | undefined,
  all: readonly DemoHostedDetails[],
  now: number,
): HostedProject => ({
  changes: [
    ...ELSEWHERE(integration ?? 'main').map(({ number, title, opened, ...change }) => ({
      ...change,
      ...referenceOf(number, title),
      headCommit: commitId(`${change.branch} published`),
      openedAt: new Date(now - opened * MINUTE).toISOString(),
    })),
    ...all.filter(({ change }) => change.state === 'open').map(openChangeOf),
  ].sort((a, b) => b.number - a.number),
  more: false,
  fork: false,
  ...(integration !== undefined
    ? {
        integration: {
          headCommit: demoBranch(integration, integration).head,
          ci: { result: 'passed', required: false, passed: 6, total: 6, seconds: 415 },
        },
      }
    : {}),
});
