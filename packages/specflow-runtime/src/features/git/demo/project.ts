import type { BranchSpecification } from '@nevo/specflow-contracts/specs';
import { BranchUpdateError, type ProjectRepository } from '@nevo/specflow-engine';

import { demoBranch } from '../../specs';
import type { HostedMerges, HostedOpenChange, HostedProject } from '../hosting/port';
import type { ProjectRepositoryReads } from '../project/reads';
import { commitId, DEMO_PROJECT_BRANCHES, type DemoProjectBranch } from './project-branches';
import { DEMO_REPOSITORY } from './pull-requests';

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

/** Of commits somebody made on the integration branch here, and never pushed. */
const OWN_COMMITS = [
  { subject: 'fix: a typing mistake in the start page', age: 3 },
  { subject: 'archive(spec): help-center', age: 5 },
];

const headOf = ({ name, subject }: Pick<DemoProjectBranch, 'name' | 'subject'>) =>
  commitId(`${name} ${subject}`);
const mergedHeadOf = (branch: DemoProjectBranch) =>
  branch.merged?.head === 'same' ? headOf(branch) : commitId(`${branch.name} merged`);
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

    const remoteHead = demoBranch(branch, branch).head;
    const shas = OWN_COMMITS.map(({ subject }) => commitId(`${branch} ${subject}`));
    const commits = OWN_COMMITS.map(({ subject, age }, index) => {
      const sha = shas[index]!;

      return {
        sha,
        shortSha: sha.slice(0, 7),
        subject,
        author: { name: 'Ann', email: 'ann@example.com' },
        authoredAt: at(age),
        parents: [shas[index + 1] ?? remoteHead],
        merge: false,
      };
    });
    const worktree = checkouts.find((checkout) => checkout.branch === branch)?.worktree;

    return {
      branch,
      head: commits[0]!.sha,
      ...(worktree ? { worktree } : {}),
      remote: { ref: `origin/${branch}`, head: remoteHead },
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
          notOnRemote: { count: own ? OWN_COMMITS.length : 0 },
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
    const head = headOf(branch);
    const isPushed = 'count' in unpushed && unpushed.count === 0;

    return {
      name,
      // Not ASCII.
      ...(/[^\u0020-\u007e]/u.test(name) ? { nameRefused: true as const } : {}),
      head,
      committedAt: at(age),
      subject,
      notOnRemote: unpushed,
      ...(state === 'published'
        ? { remoteHead: isPushed ? head : commitId(`${name} published`) }
        : {}),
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

/** What was merged from the branches of this project that no active Specification has. */
export const demoMerged = (integration: string): HostedMerges =>
  new Map(
    DEMO_PROJECT_BRANCHES.map((branch) => [
      branch.name,
      branch.merged
        ? [
            {
              ...referenceOf(branch.merged.number, branch.subject),
              base: branch.merged.base ?? integration,
              headCommit: mergedHeadOf(branch),
              mergeCommit: commitId(`${branch.name} in ${integration}`),
            },
          ]
        : [],
    ]),
  );

const referenceOf = (number: number, title: string) => ({
  number,
  reference: `#${number}`,
  title,
  url: `${DEMO_REPOSITORY}/pull/${number}`,
});

type OpenChange = Omit<HostedOpenChange, 'openedAt' | 'headCommit' | 'reference' | 'url'> & {
  /** Minutes before now. */
  readonly opened: number;
};

const passed = { result: 'passed', required: true, passed: 4, total: 4, seconds: 372 } as const;

/** One for each state a line about a pull request tells apart. */
const OPEN = (integration: string): readonly OpenChange[] => [
  {
    number: 90,
    title: 'feat: move through the list with the arrow keys',
    draft: true,
    branch: 'feature/keyboard-navigation',
    fork: false,
    base: integration,
    author: 'ann',
    opened: 25,
    ci: { result: 'running', required: true, passed: 1, total: 4, seconds: 140 },
    merge: 'refused',
  },
  {
    number: 89,
    title: 'docs: how to write a message of an error',
    draft: false,
    branch: 'docs/style-guide',
    fork: false,
    base: integration,
    author: 'ann',
    opened: 20 * 60,
    ci: passed,
    merge: 'conflict',
  },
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
    number: 87,
    title: 'feat: no notification while the page is open',
    draft: false,
    branch: 'feature/quiet-notifications',
    fork: false,
    base: 'feature/platform',
    author: 'ben',
    opened: 30 * 60,
    ci: passed,
    othersCi: 'failed',
    merge: 'allowed',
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

/** The host's side; `changes`: the open ones of the Specifications' branches. */
export const demoHostedProject = (
  integration: string | undefined,
  changes: readonly HostedOpenChange[],
  now: number,
): HostedProject => ({
  changes: [
    ...OPEN(integration ?? 'main').map(({ number, title, opened, ...change }) => {
      const local = DEMO_PROJECT_BRANCHES.find(({ name }) => name === change.branch);

      return {
        ...change,
        ...referenceOf(number, title),
        headCommit:
          local && !change.fork && 'count' in local.unpushed && local.unpushed.count === 0
            ? headOf(local)
            : commitId(`${change.branch} published`),
        openedAt: new Date(now - opened * MINUTE).toISOString(),
      };
    }),
    ...changes,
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
