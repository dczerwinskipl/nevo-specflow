/**
 * The uncommitted files of a Specification's checkout compared with its last commit, read for the
 * owner (ADR 0039): their manifest, and the unified patches of a batch of them. Who may read them is
 * decided by the caller. Reads only.
 */
import type {
  WorktreeChanges,
  WorktreePatches,
  WorktreePatchesRequest,
} from '@nevo/specflow-contracts/documents';

import type { SpecFlowEngine } from '../../../application';
import {
  openNamedBranch,
  hidingRulesOf,
  type BranchRef,
} from '../../../specs/branch-update/target';
import { DocumentError } from '../../../specs/document-rules/errors';
import type { RepositoryWorktree } from '../../../specs/project-repository';
import { hiddenIn, type HiddenCommitPaths, type HidingRules } from '../commit-changes/hidden';
import { assertPatchesRequest } from '../commit-changes/request';
import { openCheckout, readingRepository } from '../repository-read';
import { readUncommittedPaths } from './git';
import { readWorktreeManifest } from './manifest';
import { readWorktreeFilePatches } from './patches';

export { readHiddenWorktreeFiles } from './hidden';

/** A checkout whose uncommitted files are read. */
interface ReadableCheckout {
  readonly root: string;
  /** The folder of the Specification whose records the manifest tells; absent: no file is a record. */
  readonly directory?: string;
  /** What hides its files. */
  readonly rules: readonly HidingRules[];
}

async function openFiles(engine: SpecFlowEngine, ref: BranchRef): Promise<ReadableCheckout> {
  if (typeof ref === 'string') {
    const { found } = await openCheckout(engine, ref);
    const root = found.workspaceRoot;
    const manifest = found.specification.relativeManifestPath;

    return { root, directory: manifest.slice(0, manifest.lastIndexOf('/')), rules: [{ root }] };
  }

  const target = await openNamedBranch(engine, ref);
  const { checkout } = target.named;
  if (checkout === undefined || checkout.worktree.missing) {
    throw new DocumentError(
      'SPEC_SOURCE_UNAVAILABLE',
      checkout ? 'The folder of the branch is gone.' : 'The branch is checked out nowhere.',
      { cause: 'checkout-unavailable' },
    );
  }

  return { root: checkout.root, rules: hidingRulesOf(target) };
}

/** Where a branch is checked out, and how many files are not committed there. */
export type BranchWorktree =
  | { readonly state: 'none' }
  /** Git lists the folder and it is gone. */
  | { readonly state: 'missing'; readonly worktree: RepositoryWorktree }
  | {
      readonly state: 'present';
      readonly worktree: RepositoryWorktree;
      /** The commit the folder is on; absent while HEAD is not the branch, as during a rebase. */
      readonly head?: string;
      readonly uncommittedFiles: number;
    };

/** Errors: those of `openNamedBranch`, and a repository that cannot be read. */
export async function readBranchWorktree(
  engine: SpecFlowEngine,
  ref: Exclude<BranchRef, string>,
): Promise<BranchWorktree> {
  const { checkout } = (await openNamedBranch(engine, ref)).named;
  if (checkout === undefined) {
    return { state: 'none' };
  }

  const { root, worktree, head } = checkout;
  if (worktree.missing) {
    return { state: 'missing', worktree };
  }

  const { tracked, untracked } = await readingRepository(() => readUncommittedPaths(root));

  return {
    state: 'present',
    worktree,
    ...(head !== undefined ? { head } : {}),
    uncommittedFiles: tracked.size + untracked.length,
  };
}

/**
 * Every uncommitted file of the checkout of the branch `ref` says (`WorktreeChanges`), however many there
 * are. Errors: `SPEC_NOT_FOUND`, `SPEC_SOURCE_UNAVAILABLE`, and for a branch by its name those of
 * `openNamedBranch`. A file `hidden` names on
 * either path is listed `hidden`.
 */
export async function readWorktreeChanges(
  engine: SpecFlowEngine,
  ref: BranchRef,
  hidden: HiddenCommitPaths,
): Promise<WorktreeChanges> {
  const { root, directory, rules } = await openFiles(engine, ref);

  return readingRepository(async () =>
    readWorktreeManifest(root, directory, await hiddenIn(rules, hidden)),
  );
}

/**
 * The patches of a batch of uncommitted files of the checkout of the branch `ref` says
 * (`WorktreePatches`). The errors of {@link readWorktreeChanges}; `DOCUMENT_OPERATION_INVALID` for a
 * request outside its rules (those of a commit's patches), and `COMMIT_READ_STALE` when the last
 * commit or the diff settings are no longer the manifest's.
 */
export async function readWorktreePatches(
  engine: SpecFlowEngine,
  ref: BranchRef,
  request: WorktreePatchesRequest,
  hidden: HiddenCommitPaths,
): Promise<WorktreePatches> {
  assertPatchesRequest(request);
  const { root, rules } = await openFiles(engine, ref);

  return readingRepository(async () =>
    readWorktreeFilePatches(root, request, await hiddenIn(rules, hidden)),
  );
}
