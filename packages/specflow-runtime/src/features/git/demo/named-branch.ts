import {
  BranchRemoteError,
  BranchUpdateError,
  DocumentError,
  type BranchUpdateBlocker,
} from '@nevo/specflow-engine';

import { demoBranch, shownDemoCommits, type DemoBranch } from '../../specs';
import type { RepositoryBranchReads } from '../branch/reads';
import type { BranchesOnHost, NamedBranch, NamedBranchWrites } from '../hosting/source';
import { createDemoChanges } from './changes';
import type { DemoProjectDeps } from './project';
import { DEMO_PROJECT_BRANCHES, type DemoProjectBranch } from './project-branches';
import {
  DEMO_CONFLICTS,
  demoIntegration,
  demoLocalIntegration,
  demoProjectBranch,
  remoteHeadOf,
  sinceMergeOf,
} from './project-history';

type Worktree = Extract<
  Awaited<ReturnType<RepositoryBranchReads['worktree']>>,
  { readonly state: 'present' }
>['worktree'];

/** A branch the demo's Repository lists, with its commits. */
interface Found {
  readonly name: string;
  readonly own: DemoBranch;
  /** The integration branch at the remote; absent: the project names none. */
  readonly into?: { readonly name: string; readonly line: DemoBranch };
  /** How many commits the remote's branch does not have; absent: it has no such branch. */
  readonly ahead?: number;
  readonly merged?: DemoProjectBranch['merged'];
  /** How many commits it got after its merge; absent: it was not merged, or that commit is not here. */
  readonly sinceMerge?: number;
  readonly worktree?: Worktree;
  readonly specifications: readonly string[];
}

const PAGE = 50;
/** The branch the demo project protects. */
const PROTECTED = 'main';

const blocker = (
  kind: BranchUpdateBlocker['kind'],
  summary: string,
  reason: string,
  remedy: string,
): BranchUpdateBlocker => ({ kind, summary, reason, remedy });

/** The reads of a branch by its name, over the branches the demo's Repository lists. */
export function createDemoNamedBranch({ project, remote, now }: DemoProjectDeps): {
  readonly reads: RepositoryBranchReads;
  readonly onHost: Omit<BranchesOnHost<NamedBranch>, 'host'> &
    Pick<
      NamedBranchWrites,
      'assertWritable' | 'assertNoSpecificationHere' | 'whileNoSpecificationHere' | 'proposedWork'
    >;
} {
  async function find(name: string): Promise<Found | undefined> {
    const { integration, checkouts } = await project();
    const into =
      integration === undefined
        ? {}
        : { into: { name: integration, line: demoIntegration(integration) } };
    const checkout = checkouts.find(({ branch }) => branch === name);
    if (checkout) {
      const own =
        name === integration ? demoLocalIntegration(name) : demoBranch(name, integration ?? name);

      return {
        ...{ name, own, ...into, worktree: checkout.worktree },
        ahead: name === integration ? own.commits.length : 0,
        specifications:
          name === integration ? [] : checkout.specifications.map(({ specId }) => specId),
      };
    }

    const branch = DEMO_PROJECT_BRANCHES.find((one) => one.name === name);
    if (!branch) {
      return undefined;
    }

    const { merged, worktree } = branch;
    const own = demoProjectBranch(name, branch, integration ?? PROTECTED);
    const published = remoteHeadOf(branch);
    const sinceMerge = sinceMergeOf(branch);

    return {
      ...{ name, own, ...into, specifications: [] },
      ...(published !== undefined
        ? { ahead: own.commits.findIndex(({ sha }) => sha === published) }
        : {}),
      ...(merged ? { merged } : {}),
      ...(sinceMerge !== undefined ? { sinceMerge } : {}),
      ...(worktree ? { worktree: { managed: false, ...worktree, kind: 'linked' } } : {}),
    };
  }

  async function open({ branch }: NamedBranch): Promise<Found> {
    const found = await find(branch);
    if (!found) {
      throw new BranchUpdateError('BRANCH_UPDATE_NOT_FOUND', `There is no branch ${branch}.`);
    }

    return found;
  }

  /** As {@link open}, with the refusal of the reads of commits and files. */
  async function openFiles({ branch }: NamedBranch): Promise<Found> {
    const found = await find(branch);
    if (!found) {
      throw new DocumentError('COMMIT_NOT_FOUND', `There is no branch ${branch}.`, {
        cause: 'branch-not-found',
      });
    }

    return found;
  }

  async function openAgainst(ref: NamedBranch) {
    const found = await open(ref);
    if (!found.into) {
      throw new BranchUpdateError('BRANCH_UPDATE_BLOCKED', 'No integration branch is set.');
    }

    return { ...found, into: found.into };
  }

  /** What the integration branch has and the branch does not, the newest first. */
  const incomingOf = ({ own, into }: Found) => {
    const commits = into?.line.commits ?? [];
    const at = commits.findIndex(({ sha }) => sha === own.base);

    return at < 0 ? commits : commits.slice(0, at);
  };

  /** Its commits that no merged pull request brought, whatever branch that was merged into. */
  const unmergedOf = ({ own, sinceMerge }: Found) =>
    sinceMerge === undefined ? own.commits : own.commits.slice(0, sinceMerge);

  const isMergedInto = ({ merged }: Found) => merged !== undefined && merged.base === undefined;

  const pathsOf = (commits: DemoBranch['commits']) =>
    commits.flatMap(({ changes }) => changes.map(({ file }) => file.path)).sort();

  /** What the integration branch does not have of it. */
  const bringsOf = (found: Found) => (isMergedInto(found) ? unmergedOf(found) : found.own.commits);

  function conflictsOf(found: Found) {
    const theirs = new Set(pathsOf(incomingOf(found)));

    return pathsOf(bringsOf(found)).filter((path) => theirs.has(path) && DEMO_CONFLICTS.has(path));
  }

  const listed = ({ own }: Found, commits: DemoBranch['commits']) => {
    const shas = new Set(commits.map(({ sha }) => sha));

    return shownDemoCommits(own, now()).filter(({ sha }) => shas.has(sha));
  };

  const onIntegration = ({ name, into }: Found, reason: string, remedy: string) =>
    name === into?.name
      ? [blocker('on-integration-branch', `${name} is the integration branch.`, reason, remedy)]
      : [];

  const ofSpecification = ({ specifications }: Found): readonly BranchUpdateBlocker[] =>
    specifications.length === 0
      ? []
      : [
          blocker(
            'specification-branch',
            'The branch belongs to a specification.',
            'Its own page checks what the specification needs.',
            'Open the specification.',
          ),
        ];

  /** Why SpecFlow does not write to it. */
  const offLimitsOf = (found: Found): readonly BranchUpdateBlocker[] => [
    ...onIntegration(found, 'SpecFlow does not push the integration branch.', 'Push it with Git.'),
    ...(found.name === PROTECTED
      ? [
          blocker(
            'branch-protected',
            `${found.name} is protected.`,
            'The project configuration protects it.',
            'Push it with Git, or change git.commits.',
          ),
        ]
      : []),
    ...(/^[\w./-]+$/u.test(found.name)
      ? []
      : [
          blocker(
            'branch-name-refused',
            'SpecFlow does not write to a branch of this name.',
            'It takes letters without accents, digits, dots, hyphens, underscores and slashes.',
            'Use Git, or rename the branch.',
          ),
        ]),
    ...ofSpecification(found),
  ];

  const refuse = (blockers: readonly BranchUpdateBlocker[]) => {
    if (blockers.length > 0) {
      throw new BranchRemoteError('BRANCH_BLOCKED', blockers[0]!.summary, { blockers });
    }
  };

  /** Why a push of it waits. */
  const ofCheckout = ({ worktree }: Found): readonly BranchUpdateBlocker[] =>
    worktree?.missing
      ? [
          blocker(
            'worktree-missing',
            'The folder of the worktree is not there.',
            'Git still keeps the branch for it, so work can be unfinished there.',
            'Bring the folder back, or remove the worktree with Git.',
          ),
        ]
      : worktree?.rebasing
        ? [
            blocker(
              'git-operation-in-progress',
              'The branch is being rebased.',
              'Its commits are being replaced.',
              'Finish or abort the rebase with Git.',
            ),
          ]
        : [];

  const uncommittedOf = ({ own, worktree }: Found) =>
    worktree === undefined || worktree.missing ? [] : own.uncommitted;

  const changes = createDemoChanges(async (ref: NamedBranch) => {
    const { own, into } = await openFiles(ref);

    return [own, ...(into ? [into.line] : [])];
  }, now);

  async function openFolder(ref: NamedBranch): Promise<void> {
    const { worktree } = await openFiles(ref);
    if (worktree === undefined || worktree.missing) {
      throw new DocumentError(
        'SPEC_SOURCE_UNAVAILABLE',
        worktree ? 'The folder of the branch is gone.' : 'The branch is checked out nowhere.',
        { cause: 'checkout-unavailable' },
      );
    }
  }

  return {
    reads: {
      async remote(ref) {
        const found = await open(ref);
        const { name, own, into, ahead } = found;
        const outgoing = ahead === undefined ? unmergedOf(found) : own.commits.slice(0, ahead);
        const counts = { code: outgoing.length, records: 0 };

        return {
          ...remote(),
          ...(into
            ? {
                integration: {
                  branch: into.name,
                  ref: `origin/${into.name}`,
                  local: { ahead: demoLocalIntegration(into.name).commits.length, behind: 0 },
                },
              }
            : {}),
          branch: {
            name,
            head: own.head,
            state: ahead === undefined ? 'unpublished' : ahead === 0 ? 'in-sync' : 'to-push',
            ...(ahead === undefined
              ? {}
              : { remoteHead: own.commits[ahead]?.sha ?? own.base, ahead, missing: counts }),
            outgoing: { ...counts, commits: listed(found, outgoing.slice(0, 20)) },
            incoming: { total: 0, commits: [] },
          },
          blockers: [...offLimitsOf(found), ...ofCheckout(found)],
        };
      },
      async preview(ref, from) {
        const found = await open(ref);
        const { name, own, into, ahead, worktree, merged, sinceMerge } = found;
        const count = uncommittedOf(found).length;
        const ofFolder = [
          ...(worktree?.rebasing
            ? [
                blocker(
                  'git-operation-in-progress',
                  'Another Git operation (a merge, rebase, cherry-pick or revert) is unfinished in this checkout.',
                  'An update cannot start on top of another operation.',
                  'Finish or abort it with Git, then update.',
                ),
              ]
            : []),
          ...(count > 0
            ? [
                {
                  ...blocker(
                    'uncommitted-changes',
                    `${count} uncommitted ${count === 1 ? 'file' : 'files'} in the folder of the branch.`,
                    'An update merges into the files there; uncommitted ones would mix with the merge or be overwritten.',
                    'Commit or stash them with Git, then update.',
                  ),
                  count,
                },
              ]
            : []),
        ];
        const nothing = { count: 0, paths: [] };
        if (from === 'upstream') {
          return {
            ...{ branch: name, head: own.head },
            ...(ahead === undefined
              ? {}
              : {
                  integration: {
                    ...{ branch: name, source: 'upstream', remote: 'origin' },
                    commit: own.commits[ahead]?.sha ?? own.base,
                  },
                  relation: { ahead, behind: 0, upToDate: true, bothSides: nothing },
                }),
            blockers: [
              ...ofFolder,
              ...(ahead === undefined
                ? [
                    blocker(
                      'not-on-remote',
                      `${name} is not on origin.`,
                      'There is nothing to merge.',
                      'Push the branch, or fetch.',
                    ),
                  ]
                : []),
            ],
          };
        }

        const behind = incomingOf(found).length;
        const conflicts = conflictsOf(found);

        return {
          ...{ branch: name, head: own.head },
          ...(into
            ? {
                integration: {
                  ...{ branch: into.name, source: 'configured', remote: 'origin' },
                  commit: into.line.head,
                },
                relation: {
                  ...{ mergeBase: own.base, ahead: own.commits.length, behind },
                  upToDate: behind === 0,
                  bothSides: { count: conflicts.length, paths: conflicts },
                },
              }
            : {}),
          ...(merged && isMergedInto(found)
            ? sinceMerge === undefined
              ? { mergedUnknown: true }
              : { merged: { references: [`#${merged.number}`] } }
            : {}),
          blockers: [
            ...ofFolder,
            ...(into
              ? onIntegration(
                  found,
                  'An update merges the integration branch into another branch.',
                  'Pull the integration branch instead.',
                )
              : [
                  blocker(
                    'integration-target-missing',
                    'No integration branch is set.',
                    'SpecFlow must know which branch an update merges.',
                    'Set git.integrationTargetBranch.',
                  ),
                ]),
            ...(name === PROTECTED
              ? [
                  blocker(
                    'branch-protected',
                    `SpecFlow does not commit on ${name}.`,
                    'The project configuration protects it.',
                    'Update it with Git yourself, or change git.commits.',
                  ),
                ]
              : []),
          ],
        };
      },
      async commits(ref, { range, search, limit = PAGE, cursor }) {
        const isOfRemote = range === 'outgoing' || range === 'origin';
        const found = isOfRemote ? await open(ref) : await openAgainst(ref);
        const { own, into, ahead } = found;
        const whole =
          range === 'incoming'
            ? shownDemoCommits(into!.line, now()).slice(0, incomingOf(found).length)
            : listed(
                found,
                range === 'branch'
                  ? own.commits
                  : range === 'origin'
                    ? []
                    : ahead === undefined
                      ? unmergedOf(found)
                      : own.commits.slice(0, ahead),
              );
        const text = search?.toLowerCase();
        const all =
          text === undefined
            ? whole
            : whole.filter(
                ({ sha, subject, author }) =>
                  sha.startsWith(text) ||
                  subject.toLowerCase().includes(text) ||
                  author.name.toLowerCase().includes(text),
              );
        const from = Number(cursor ?? 0);
        const next = from + limit;

        return {
          range,
          ...(!isOfRemote && into
            ? { integration: { branch: into.name, remote: 'origin', commit: into.line.head } }
            : {}),
          head: own.head,
          total: all.length,
          commits: all.slice(from, next),
          ...(next < all.length ? { nextCursor: String(next) } : {}),
        };
      },
      async comparison(ref) {
        const found = await openAgainst(ref);
        const { own, into, merged, sinceMerge } = found;
        const conflicts = conflictsOf(found);
        const brings = bringsOf(found);
        const paths = pathsOf(brings);
        const total = own.commits.length;
        const isKnown = isMergedInto(found) && sinceMerge !== undefined;

        return {
          head: own.head,
          tip: into.line.head,
          conflicts:
            conflicts.length === 0
              ? { state: 'none' }
              : { state: 'exact', paths: conflicts, total: conflicts.length },
          commits: {
            total,
            merged: isKnown ? [{ reference: `#${merged!.number}`, count: total - sinceMerge }] : [],
            rest: isKnown ? sinceMerge : total,
          },
          integration:
            isMergedInto(found) && !isKnown
              ? { state: 'unknown', reason: 'merged-commits-missing' }
              : paths.length === 0
                ? { state: 'integrated' }
                : {
                    state: 'changes',
                    // After a merge the diff is of what came later.
                    base: isKnown ? own.commits[sinceMerge]!.sha : own.base,
                    paths,
                    total: paths.length,
                  },
        };
      },
      async conflictPatches(ref, { head, tip, paths }) {
        const found = await openAgainst(ref);
        const conflicts = new Set(conflictsOf(found));

        return {
          head,
          tip,
          files: paths.map((path) => {
            const patch = conflicts.has(path) ? DEMO_CONFLICTS.get(path) : undefined;

            return patch === undefined
              ? { path, state: 'missing' }
              : { path, state: 'patch', patch, bytes: Buffer.byteLength(patch) };
          }),
        };
      },
      commitChanges: (ref, sha) => changes.commitChanges(ref, sha, 'branch'),
      commitPatches: (ref, sha, request) => changes.commitPatches(ref, sha, request, 'branch'),
      rangeChanges: (ref, base, head) => changes.rangeChanges(ref, base, head, 'branch'),
      rangePatches: (ref, base, head, request) =>
        changes.rangePatches(ref, base, head, request, 'branch'),
      async worktree(ref) {
        const found = await openFiles(ref);
        const { worktree } = found;

        return worktree === undefined
          ? { state: 'none' }
          : worktree.missing
            ? { state: 'missing', worktree }
            : {
                state: 'present',
                worktree,
                ...(worktree.rebasing ? {} : { head: found.own.head }),
                uncommittedFiles: uncommittedOf(found).length,
              };
      },
      specifications: async (ref) => (await openFiles(ref)).specifications,
      async worktreeChanges(ref) {
        await openFolder(ref);

        return changes.worktreeChanges(ref);
      },
      async worktreePatches(ref, request) {
        await openFolder(ref);

        return changes.worktreePatches(ref, request);
      },
    },
    onHost: {
      async branchOf(ref) {
        const { name, into } = await open(ref);

        return { branch: name, ...(into ? { integration: into.name } : {}) };
      },
      behind: async (ref) => {
        const found = await open(ref);

        return found.into && incomingOf(found).length;
      },
      async ranges(ref, proposed) {
        const { own } = await open(ref);
        const here = new Set(own.commits.map(({ sha }) => sha));

        return proposed.map(({ baseCommit: base, headCommit: head }) =>
          here.has(head) && base !== '' ? { base, head } : undefined,
        );
      },
      fetchHeads: () => Promise.resolve(),
      async assertWritable(ref) {
        refuse(offLimitsOf(await open(ref)));
      },
      async assertNoSpecificationHere(ref) {
        refuse(ofSpecification(await open(ref)));
      },
      async whileNoSpecificationHere(ref, action) {
        refuse(ofSpecification(await open(ref)));

        return action();
      },
      // Every open one of the demo has work that the integration branch does not have.
      proposedWork: () => Promise.resolve({ state: 'not-integrated', reason: 'work-missing' }),
    },
  };
}
