/**
 * A commit's changes, read for the owner (ADR 0029's Git view of a Specification, ADR 0039): the
 * manifest of a commit compared with its first parent, and the unified patches of a batch of its
 * files; and the same two reads of a range (#428 B4). Which commits and ranges are readable depends on the reader's {@link CommitReadAccess} and is
 * checked before any repository content is read. Reads only.
 */
import type {
  CommitChanges,
  CommitPatches,
  CommitPatchesRequest,
  RangeChanges,
  RangePatches,
} from '@nevo/specflow-contracts/documents';

import { readRegistrySnapshot, type SpecFlowEngine } from '../../../application';
import { ATTR_SOURCE_MIN_GIT, supportsAttrSource } from '../../../git/attr-source';
import { DocumentError } from '../../../specs/document-rules/errors';
import {
  integrationBranchOf,
  resolveIntegrationBranch,
  type IntegrationBranch,
} from '../../../specs/integration-branch';
import { isAncestor, isObjectId, mergeBase, resolveCommit } from '../../../specs/branch-update/git';
import {
  openNamedBranch,
  ruleFoldersOf,
  type BranchRef,
} from '../../../specs/branch-update/target';
import { SPECIFICATION_ROOT } from '../../../specs/repository';
import {
  findRemoteBranch,
  findUpstreamBranch,
  type RemoteBranch,
} from '../../../version-control/remote/branches';
import type { GitWorktreePolicy } from '../../../version-control/worktrees/policy';
import type { AgentAttemptDependencies } from '../../agent/dependencies';
import { openCheckout, readingRepository } from '../repository-read';
import { commitNotFound, isInHistoryOf } from './git';
import { hiddenIn, type HiddenCommitPaths } from './hidden';
import { readCommitManifest, readRangeManifest } from './manifest';
import { inBatches, readCommitFilePatches, readRangeFilePatches } from './patches';
import { isAttemptCommitOf } from './provenance';
import { assertCommitSha, assertPatchesRequest } from './request';

export type { HiddenCommitPaths } from './hidden';

/** Proposed ranges read at a time, a few Git processes each. */
const RANGE_CONCURRENCY = 4;

/** Absent: attempt commits are not opened. A branch by its name has none of its own. */
type Dependencies = Pick<AgentAttemptDependencies, 'workflow' | 'journal'> | undefined;

/**
 * Which commits of a Specification its reader may open (ADR 0039). `attempts`: only a commit an
 * agent attempt of the Specification or of one of its Tasks recorded (`isAttemptCommitOf`).
 * `branch`: those, and every commit in the history of the HEAD of the Specification's checkout, of its
 * integration branch, or of the branch of the same name on the project's remote, for a reader who may
 * read the project's repository. Any other commit reads exactly as an unknown one. Of a branch by its
 * name only `branch` opens anything: the history of that branch in place of HEAD's.
 */
export type CommitReadAccess = 'attempts' | 'branch';

/** The branch whose commits are read, and where Git is asked. */
interface ReadableBranch {
  readonly root: string;
  readonly policy: GitWorktreePolicy;
  /** The branch itself, as Git takes it. */
  readonly head: string;
  readonly integration: () => Promise<IntegrationBranch | undefined>;
  /** The branch of the same name on the project's remote. */
  readonly published: () => Promise<RemoteBranch | undefined>;
  /** The folder of the Specification whose records a manifest tells; absent: no file is a record. */
  readonly directory?: string;
  /** The folders whose rules hide its files. */
  readonly ruleFolders: readonly string[];
}

/** The branch {@link BranchRef} says, with the refusals of a commit read. */
async function openBranch(engine: SpecFlowEngine, ref: BranchRef): Promise<ReadableBranch> {
  if (typeof ref === 'string') {
    return openOwnBranch(engine, ref);
  }

  const target = await openNamedBranch(engine, ref);
  const { root, policy, integration, named } = target;

  return {
    root,
    policy,
    head: named.head,
    integration: () => Promise.resolve('missing' in integration ? undefined : integration),
    published: () => findRemoteBranch(root, named.name, policy.integrationTargetBranch),
    ruleFolders: ruleFoldersOf(target),
  };
}

/**
 * The branch checked out for the Specification. Its folder is the one its attempts ran in
 * (`specs/active/<slug>`): an archived Specification has moved since.
 */
async function openOwnBranch(engine: SpecFlowEngine, specId: string): Promise<ReadableBranch> {
  const { policy, found } = await openCheckout(engine, specId);
  const root = found.workspaceRoot;

  return {
    root,
    policy,
    head: 'HEAD',
    integration: async () => {
      const registry = await readRegistrySnapshot(engine);
      const workspace = registry.workspaces.find(
        (entry) => entry.workspaceId === found.workspaceId,
      );

      return workspace ? integrationBranchOf(workspace, policy) : undefined;
    },
    published: () => findUpstreamBranch(root, policy.integrationTargetBranch),
    directory: `${SPECIFICATION_ROOT}/active/${found.specification.slug}`,
    ruleFolders: [root],
  };
}

/**
 * The tips whose history `branch` access opens beside the branch itself, as of the last fetch: the
 * integration branch, and the branch of the same name on the project's remote.
 */
async function otherTips({
  root,
  policy,
  integration: integrationOf,
  published,
}: ReadableBranch): Promise<readonly string[]> {
  const integration = await integrationOf();
  const branches = await Promise.all([
    integration && resolveIntegrationBranch(root, integration, policy),
    published(),
  ]);

  return branches.flatMap((branch) => (branch?.commit !== undefined ? [branch.commit] : []));
}

/** Whether `branch` access opens `sha`. The branch first: one Git process answers most reads. */
async function isInReadableHistory(branch: ReadableBranch, sha: string): Promise<boolean> {
  const { root, head } = branch;
  if (await isInHistoryOf(root, head, sha)) {
    return true;
  }

  const found = await Promise.all(
    (await otherTips(branch)).map((tip) => isInHistoryOf(root, tip, sha)),
  );

  return found.includes(true);
}

/**
 * The branch once the range `base`..`head` is proven readable: under `branch` access, `head` is a
 * commit it opens and `base` is in the history of `head`, so it opens `base` and every commit between
 * them too. A range stays readable while the branches only move forward. Any other range, and every one
 * under `attempts` access, is `COMMIT_NOT_FOUND` with the one message of an unknown commit.
 */
async function openReadableRange(
  engine: SpecFlowEngine,
  ref: BranchRef,
  base: string,
  head: string,
  access: CommitReadAccess,
): Promise<ReadableBranch> {
  const branch = await openBranch(engine, ref);
  const readable =
    access === 'branch' &&
    (await readingRepository(
      async () =>
        (await isInHistoryOf(branch.root, head, base)) && (await isInReadableHistory(branch, head)),
    ));
  if (!readable) {
    throw commitNotFound();
  }

  return branch;
}

/** Two full commit ids. */
export interface CommitRange {
  readonly base: string;
  readonly head: string;
}

/**
 * What each of `proposed` brings, in their order: the range from where `head` left `base` to `head`.
 * `undefined` for one whose commits are not both here or not readable under `branch` access, or that
 * brings nothing. The answers are kept (`askFixed`), so asking again costs little; never a fetch.
 */
export async function readProposedRanges(
  engine: SpecFlowEngine,
  ref: BranchRef,
  proposed: readonly CommitRange[],
): Promise<readonly (CommitRange | undefined)[]> {
  if (proposed.length === 0) {
    return [];
  }

  const branch = await openBranch(engine, ref);
  const { root } = branch;
  const [current, others] = await Promise.all([
    resolveCommit(root, branch.head),
    otherTips(branch),
  ]);
  const tips = [...(current !== undefined ? [current] : []), ...others];

  const isHere = async (commit: string) =>
    isObjectId(commit) && (await resolveCommit(root, commit)) !== undefined;

  return inBatches(proposed, RANGE_CONCURRENCY, async ({ head, base: target }) => {
    if (!(await isHere(head)) || !(await isHere(target))) {
      return undefined;
    }

    const [base, ...found] = await Promise.all([
      mergeBase(root, target, head),
      ...tips.map((tip) => isAncestor(root, head, tip)),
    ]);

    return base !== undefined && base !== head && found.includes(true) ? { base, head } : undefined;
  });
}

/**
 * The branch once `sha` is proven readable under `access`: with `branch` access in a history it opens
 * first (cheaper than the attempts' journals), then an attempt commit of it.
 * `SPEC_SOURCE_UNAVAILABLE` with Git off or its checkout unavailable, `COMMIT_NOT_FOUND` for any other
 * commit, with one message whatever the reason, so a reader cannot tell a commit elsewhere from an
 * unknown one.
 */
async function openReadableCommit(
  engine: SpecFlowEngine,
  dependencies: Dependencies,
  ref: BranchRef,
  sha: string,
  access: CommitReadAccess,
): Promise<ReadableBranch> {
  const branch = await openBranch(engine, ref);
  const readable =
    (access === 'branch' && (await readingRepository(() => isInReadableHistory(branch, sha)))) ||
    (typeof ref === 'string' &&
      dependencies !== undefined &&
      (await isAttemptCommitOf(dependencies, ref, sha)));
  if (!readable) {
    throw commitNotFound();
  }

  return branch;
}

/**
 * A commit's changes read attributes from the commit's own tree (`git --attr-source`, Git 2.41 or
 * newer); an older Git refuses with `SPEC_SOURCE_UNAVAILABLE` and cause `git-version-unsupported`
 * before any read. Probed once per Git executable (`supportsAttrSource`); nothing else needs it.
 */
async function assertCommitReadSupported(root: string): Promise<void> {
  if (!(await supportsAttrSource(root))) {
    throw new DocumentError(
      'SPEC_SOURCE_UNAVAILABLE',
      `Reading a commit's changes needs Git ${ATTR_SOURCE_MIN_GIT} or newer.`,
      { cause: 'git-version-unsupported' },
    );
  }
}

/**
 * The manifest of the commit `sha` of the branch `ref` says (`CommitChanges`), readable under `access`
 * (an attempt commit by default). Errors: `DOCUMENT_OPERATION_INVALID` (not a full commit
 * id), `SPEC_NOT_FOUND`, `SPEC_SOURCE_UNAVAILABLE` (`git-version-unsupported` below Git 2.41),
 * `COMMIT_NOT_FOUND` (not readable under `access`, or the object is gone). A file `hidden` names on
 * either path is listed `hidden`.
 */
export async function readCommitChanges(
  engine: SpecFlowEngine,
  dependencies: Dependencies,
  ref: BranchRef,
  sha: string,
  hidden: HiddenCommitPaths,
  access: CommitReadAccess = 'attempts',
): Promise<CommitChanges> {
  assertCommitSha(sha);
  const { root, directory, ruleFolders } = await openReadableCommit(
    engine,
    dependencies,
    ref,
    sha,
    access,
  );

  return readingRepository(async () => {
    await assertCommitReadSupported(root);

    return readCommitManifest(root, sha, directory, await hiddenIn(ruleFolders, hidden));
  });
}

/**
 * The patches of a batch of files of the commit `sha` of the branch `ref` says
 * (`CommitPatches`), readable under `access` as {@link readCommitChanges}. The errors of
 * {@link readCommitChanges}; `DOCUMENT_OPERATION_INVALID` also for a request outside its rules (1
 * to 15 unique files, `full` with exactly one, the manifest's `readKey`), and `COMMIT_READ_STALE`
 * when the repository's read key has changed since. A hidden file is answered `missing`, as an
 * unknown one is.
 */
export async function readCommitPatches(
  engine: SpecFlowEngine,
  dependencies: Dependencies,
  ref: BranchRef,
  sha: string,
  request: CommitPatchesRequest,
  hidden: HiddenCommitPaths,
  access: CommitReadAccess = 'attempts',
): Promise<CommitPatches> {
  assertCommitSha(sha);
  assertPatchesRequest(request);
  const { root, ruleFolders } = await openReadableCommit(engine, dependencies, ref, sha, access);

  return readingRepository(async () => {
    await assertCommitReadSupported(root);

    return readCommitFilePatches(root, sha, request, await hiddenIn(ruleFolders, hidden));
  });
}

/**
 * The manifest of the range `base`..`head` of the branch `ref` says (`RangeChanges`, #428 B4):
 * the tree of `head` compared with the tree of `base`, readable as {@link openReadableRange} says. The
 * errors of {@link readCommitChanges}; any other range is `COMMIT_NOT_FOUND` exactly as an
 * unknown commit. A file `hidden` names on either path is listed `hidden`.
 */
export async function readRangeChanges(
  engine: SpecFlowEngine,
  ref: BranchRef,
  base: string,
  head: string,
  hidden: HiddenCommitPaths,
  access: CommitReadAccess,
): Promise<RangeChanges> {
  assertCommitSha(base);
  assertCommitSha(head);
  const { root, directory, ruleFolders } = await openReadableRange(engine, ref, base, head, access);

  return readingRepository(async () => {
    await assertCommitReadSupported(root);

    return readRangeManifest(root, base, head, directory, await hiddenIn(ruleFolders, hidden));
  });
}

/**
 * The patches of a batch of files of the range `base`..`head` of the branch `ref` says
 * (`RangePatches`), readable as {@link readRangeChanges}, with the request rules and errors of
 * {@link readCommitPatches}. A hidden file is answered `missing`, as an unknown one is.
 */
export async function readRangePatches(
  engine: SpecFlowEngine,
  ref: BranchRef,
  base: string,
  head: string,
  request: CommitPatchesRequest,
  hidden: HiddenCommitPaths,
  access: CommitReadAccess,
): Promise<RangePatches> {
  assertCommitSha(base);
  assertCommitSha(head);
  assertPatchesRequest(request);
  const { root, ruleFolders } = await openReadableRange(engine, ref, base, head, access);

  return readingRepository(async () => {
    await assertCommitReadSupported(root);

    return readRangeFilePatches(root, base, head, request, await hiddenIn(ruleFolders, hidden));
  });
}
