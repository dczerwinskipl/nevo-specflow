import type { SpecFlowEngine } from '../../application';
import { withProjectControlLock } from '../../project/control-lock';
import { runReadRequest } from '../../project/request-verification-memo';
import type { WorkspaceRegistry } from '../../project/workspace/registry/types';
import { matchesBranchPattern } from '../../version-control/commits/branch-patterns';
import { isAcceptedBranchName } from '../../version-control/git/refs';
import {
  mergeBase,
  resolveBranchUpdateTarget,
  resolveCommit,
  type BranchRef,
  type BranchUpdateBlocker,
  type NamedBranchTarget,
} from '../branch-update';
import { resolveIntegrationBranch } from '../integration-branch';
import { findPendingClose, isUnmergedArchive } from '../lifecycle/pending';
import {
  readRepositorySpecifications,
  type BranchSpecification,
  type RepositorySpecifications,
} from '../project-repository/specifications';
import { findWorktreeOf, readRepositoryWorktrees } from '../project-repository/worktrees';
import { verifyWorkspacesForRead } from '../workspaces/inspection';
import { BranchRemoteError } from './errors';
import { ACTIVE_FOLDER, ARCHIVE_FOLDER, slugsAt, slugsIn } from './specification-folders';

/**
 * What SpecFlow may do with a branch by its name, whoever made it. A branch that belongs to a
 * Specification is written through that one, which knows what else has to hold.
 */

const NAME_REFUSED: BranchUpdateBlocker = {
  kind: 'branch-name-refused',
  summary: 'SpecFlow does not write to a branch of this name.',
  reason: 'It takes letters without accents, digits, dots, hyphens, underscores and slashes.',
  remedy: 'Use Git, or rename the branch.',
};
const OF_SPECIFICATION: BranchUpdateBlocker = {
  kind: 'specification-branch',
  summary: 'The branch belongs to a specification.',
  reason: 'Its own page checks what the specification needs.',
  remedy: 'Open the specification.',
};
/** SpecFlow does not have that one here, so there may be no page to open. */
const OF_ACTIVE_FILES: BranchUpdateBlocker = {
  kind: 'specification-branch',
  summary: 'The branch changes files of an active specification.',
  reason: 'SpecFlow writes to it only through that specification.',
  remedy: 'Use Git, or work on it through that specification.',
};
const UNKNOWN: BranchUpdateBlocker = {
  kind: 'specifications-unknown',
  summary: 'It cannot be told whether the branch belongs to a specification.',
  reason: 'The files of a specification or the record of a Close cannot be read.',
  remedy: 'Repair them, or use Git.',
};
const MISSING: BranchUpdateBlocker = {
  kind: 'worktree-missing',
  summary: 'The folder of the worktree is not there.',
  reason: 'Git still keeps the branch for it, so work can be unfinished there.',
  remedy: 'Bring the folder back, or remove the worktree with Git.',
};
const REBASING: BranchUpdateBlocker = {
  kind: 'git-operation-in-progress',
  summary: 'The branch is being rebased.',
  reason: 'Its commits are being replaced.',
  remedy: 'Finish or abort the rebase with Git.',
};
const NOT_OURS: BranchUpdateBlocker = {
  kind: 'worktree-unmanaged',
  summary: 'The branch is checked out in a worktree SpecFlow does not know.',
  reason: 'SpecFlow changes no files there.',
  remedy: 'Use Git there.',
};

/** The kinds that stop every write, also one that sends nothing from here. */
const OFF_LIMITS: ReadonlySet<BranchUpdateBlocker['kind']> = new Set([
  'branch-name-refused',
  'specification-branch',
  'specifications-unknown',
]);

export const isOffLimits = (blockers: readonly BranchUpdateBlocker[]): boolean =>
  blockers.some(({ kind }) => OFF_LIMITS.has(kind));

/** Why the name, or whose branch it is, keeps SpecFlow from it. Never names a Specification. */
export async function ownershipBlockers(
  engine: SpecFlowEngine,
  target: NamedBranchTarget,
): Promise<readonly BranchUpdateBlocker[]> {
  if (!isAcceptedBranchName(target.named.name)) {
    return [NAME_REFUSED];
  }

  switch (await ownershipOf(engine, target)) {
    case 'here':
      return [OF_SPECIFICATION];
    case 'in-commits':
      return [OF_ACTIVE_FILES];
    case 'unknown':
      return [UNKNOWN];
    case 'none':
      return [];
  }
}

/** What the checkout of the branch has against sending it. Uncommitted files are not sent. */
export function checkoutBlockers({
  named: { checkout },
}: NamedBranchTarget): readonly BranchUpdateBlocker[] {
  return checkout?.worktree.missing ? [MISSING] : checkout?.worktree.rebasing ? [REBASING] : [];
}

/** What it has against moving the branch with the files there; who uses it now is not a part of it. */
export function moveBlockers(target: NamedBranchTarget): readonly BranchUpdateBlocker[] {
  const found = checkoutBlockers(target);
  const worktree = target.named.checkout?.worktree;
  const isUnknown = worktree?.kind === 'linked' && worktree.workspaceId === undefined;

  return found.length === 0 && isUnknown ? [NOT_OURS] : found;
}

/**
 * Refuses (`BRANCH_BLOCKED`) a write to a branch by its name that is not one SpecFlow writes to: the
 * integration branch, a protected one, one of a Specification, or one with a name it does not take. For
 * a Specification's id it does nothing: that one's own checks hold.
 */
export async function assertBranchWritable(engine: SpecFlowEngine, ref: BranchRef): Promise<void> {
  if (typeof ref !== 'string') {
    assertNoBlockers(await writeBlockers(engine, await resolveBranchUpdateTarget(engine, ref)));
  }
}

/**
 * Refuses (`BRANCH_BLOCKED`) to merge a change request of the branch, or to end its draft, when the page of
 * a Specification does that: an active one that can be read, with the folder on the branch or rebasing it. Also
 * while a Close of one has still something to do. Nothing is sent from here, so in every other case the
 * host alone decides, or nothing in SpecFlow could merge what the host allows. The change requests of
 * the integration branch and of a protected one belong to no Specification.
 */
export async function assertNoSpecificationHere(
  engine: SpecFlowEngine,
  ref: Exclude<BranchRef, string>,
): Promise<void> {
  const target = await resolveBranchUpdateTarget(engine, ref);
  if (sharedBranchBlockers(target).length > 0) {
    return;
  }

  const { registry, named } = target;
  const { worktree, head } = named.checkout ?? {};
  // In the middle of a bisect HEAD is on no branch, and the page of the Specification finds none.
  const isThere = !worktree?.missing && (head !== undefined || worktree?.rebasing === true);
  const isSettledThere = await runReadRequest(async () => {
    const found = await readSpecificationsHere(engine, target);

    return hasOneOn(
      found,
      named.name,
      async (one) =>
        (isThere && one.record !== undefined && isActive(found, one)) ||
        (await hasUnfinishedClose(engine, registry, found, one)),
    );
  });
  assertNoBlockers(isSettledThere ? [OF_SPECIFICATION] : []);
}

/**
 * Runs `action` under the control lock when {@link assertNoSpecificationHere} admits it there: nothing of
 * SpecFlow changes a branch or starts a Close meanwhile.
 */
export const whileNoSpecificationHere = <T>(
  engine: SpecFlowEngine,
  ref: Exclude<BranchRef, string>,
  action: () => Promise<T>,
): Promise<T> =>
  withProjectControlLock(engine.context, async () => {
    await assertNoSpecificationHere(engine, ref);

    return action();
  });

export function assertNoBlockers(blockers: readonly BranchUpdateBlocker[]): void {
  if (blockers.length > 0) {
    throw new BranchRemoteError('BRANCH_BLOCKED', blockers[0]!.summary, { blockers });
  }
}

export async function writeBlockers(
  engine: SpecFlowEngine,
  target: NamedBranchTarget,
): Promise<readonly BranchUpdateBlocker[]> {
  const shared = sharedBranchBlockers(target);

  return shared.length > 0 ? shared : ownershipBlockers(engine, target);
}

/** The integration branch and a protected one. */
function sharedBranchBlockers({
  integration,
  policy,
  named,
}: NamedBranchTarget): readonly BranchUpdateBlocker[] {
  const branch = named.name;
  const isIntegration =
    branch === policy.integrationTargetBranch ||
    ('branch' in integration && branch === integration.branch);
  if (isIntegration) {
    return [
      {
        kind: 'on-integration-branch',
        summary: `${branch} is the integration branch.`,
        reason: 'Other branches are merged into it.',
        remedy: 'Use Git.',
        branch,
      },
    ];
  }

  if (policy.commits.protectedBranches.some((pattern) => matchesBranchPattern(pattern, branch))) {
    return [
      {
        kind: 'branch-protected',
        summary: `${branch} is protected.`,
        reason: 'git.commits: branch-protected.',
        remedy: 'Use Git, or change git.commits.',
        branch,
      },
    ];
  }

  return [];
}

/**
 * Whose branch it is: of a Specification that SpecFlow has here, active or closed with a Close that has
 * still something to do; of one that only the commits of the branch show; or of none. `unknown`: files of
 * a Specification or the journals of the Closes cannot be read.
 */
type Ownership = 'here' | 'in-commits' | 'unknown' | 'none';

/** Checkouts are verified from disk, as for every read: nothing is written by it. */
const ownershipOf = (engine: SpecFlowEngine, target: NamedBranchTarget): Promise<Ownership> =>
  runReadRequest(async () => {
    const { registry, policy, named } = target;
    const found = await readSpecificationsHere(engine, target);
    const isOwned = await hasOneOn(
      found,
      named.name,
      async (one) =>
        isActive(found, one) || (await hasUnfinishedClose(engine, registry, found, one)),
    );
    if (isOwned) {
      return 'here';
    }

    if (found.incomplete) {
      return 'unknown';
    }

    // Work of another branch that this one was started from, or that was merged into it.
    const elsewhere = new Set(
      [...found.onBranch].flatMap(([branch, entries]) =>
        branch === named.name || branch === policy.integrationTargetBranch
          ? []
          : entries.flatMap(({ record }) => (record ? [record.slug] : [])),
      ),
    );

    return (await activeInCommits(target)).some((slug) => !elsewhere.has(slug))
      ? 'in-commits'
      : 'none';
  });

/** The Specifications SpecFlow has here, with the ones of the branch under its name. */
async function readSpecificationsHere(
  engine: SpecFlowEngine,
  { registry, root, policy, named: { name, head } }: NamedBranchTarget,
): Promise<RepositorySpecifications> {
  const { unusable } = await verifyWorkspacesForRead(engine, registry);
  const listed = await readRepositoryWorktrees(engine, registry, unusable);
  const own = await findWorktreeOf(root, listed, name);

  return readRepositorySpecifications(engine, registry, {
    unusable,
    worktrees: listed.map((entry) => (entry.root === own?.root ? own : entry)),
    branches: [{ name, head }],
    integrationBranch: policy.integrationTargetBranch,
  });
}

async function hasOneOn(
  { onBranch }: RepositorySpecifications,
  branch: string,
  isMeant: (specification: BranchSpecification) => Promise<boolean>,
): Promise<boolean> {
  for (const specification of onBranch.get(branch) ?? []) {
    if (await isMeant(specification)) {
      return true;
    }
  }

  return false;
}

/** Also one whose files cannot be read, unless a Close is done with it. */
const isActive = (
  { closed }: RepositorySpecifications,
  { specId, record }: BranchSpecification,
): boolean => record?.location !== 'archive' && !closed.has(specId);

async function hasUnfinishedClose(
  engine: SpecFlowEngine,
  registry: WorkspaceRegistry,
  { incomplete }: RepositorySpecifications,
  { specId }: BranchSpecification,
): Promise<boolean> {
  try {
    return (
      (await findPendingClose(engine, specId)) !== undefined ||
      (await isUnmergedArchive(engine, registry, specId))
    );
  } catch (error) {
    if (incomplete) {
      return false;
    }

    throw error;
  }
}

/**
 * The folders under `specs/active` that the branch itself added or changed and that are still there:
 * a Specification of the main folder is on no list while that folder is on another branch, and one from
 * another computer is on none at all. One that the integration branch has archived is over.
 */
async function activeInCommits({
  root,
  integration,
  policy,
  named: { head },
}: NamedBranchTarget): Promise<readonly string[]> {
  let own = [...(await slugsAt(root, ACTIVE_FOLDER, head))];
  if (own.length === 0 || 'missing' in integration) {
    return own;
  }

  // A Specification committed on the integration branch here may not be pushed yet.
  const tips = await Promise.all([
    resolveIntegrationBranch(root, integration, policy).then(({ commit }) => commit),
    resolveCommit(root, 'refs/heads/' + integration.branch),
  ]);
  for (const tip of new Set(tips)) {
    const base = tip === undefined ? undefined : await mergeBase(root, tip, head);
    if (tip === undefined || base === undefined) {
      continue;
    }

    const [changed, archived] = await Promise.all([
      slugsIn(root, ACTIVE_FOLDER, ['diff', '--no-renames', '--name-only', '-z', base, head]),
      slugsAt(root, ARCHIVE_FOLDER, tip),
    ]);
    own = own.filter((slug) => changed.has(slug) && !archived.has(slug));
  }

  return own;
}
