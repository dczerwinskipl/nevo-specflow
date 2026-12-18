/**
 * A commit's changes, read for the owner (ADR 0029's Git view of a Specification, ADR 0039): the
 * manifest of a commit compared with its first parent, and the unified patches of a batch of its
 * files. Which commits are readable depends on the reader's {@link CommitReadAccess} and is checked
 * before any repository content is read. Reads only.
 */
import type {
  CommitChanges,
  CommitPatches,
  CommitPatchesRequest,
} from '@nevo/specflow-contracts/documents';

import type { SpecFlowEngine } from '../../../application';
import { ATTR_SOURCE_MIN_GIT, supportsAttrSource } from '../../../git/attr-source';
import { GitCapabilityError } from '../../../git/errors';
import { DocumentError } from '../../../specs/document-rules/errors';
import { resolveSpecificationForRead } from '../../../specs/discovery';
import { SPECIFICATION_ROOT } from '../../../specs/repository';
import { readProjectGitPolicy } from '../../../version-control/worktrees/config';
import type { AgentAttemptDependencies } from '../../agent/dependencies';
import { gitFailureCause, isReachableFromHead } from './git';
import { readCommitManifest } from './manifest';
import { readCommitFilePatches } from './patches';
import { isAttemptCommitOf } from './provenance';
import { assertCommitSha, assertPatchesRequest } from './request';

type Dependencies = Pick<AgentAttemptDependencies, 'workflow' | 'journal'>;

/**
 * Which repository paths are hidden from the reader of a commit's changes, for the checkout root
 * the commit is read in (the Runtime's file exclusions: its sensitive file rules and the root's
 * `.nevoignore`). A hidden file is listed without its details and its patch is never read.
 */
export type HiddenCommitPaths = (root: string) => Promise<(path: string) => boolean>;

/**
 * Which commits of a Specification its reader may open (ADR 0039). `attempts`: only a commit an
 * agent attempt of the Specification or of one of its Tasks recorded (`isAttemptCommitOf`).
 * `branch`: those, and every commit reachable from the HEAD of the Specification's checkout (its
 * branch's history, commits already in the integration branch included), for a reader who may read
 * the project's repository. Any other commit reads exactly as an unknown one.
 */
export type CommitReadAccess = 'attempts' | 'branch';

/**
 * The repository root of the Specification and its folder when its attempts ran
 * (`specs/active/<slug>`: an archived Specification has moved since), once `sha` is proven readable
 * under `access`: reachable from the checkout's HEAD first with `branch` access (one Git process,
 * cheaper than the attempts' journals), then an attempt commit of it. `SPEC_SOURCE_UNAVAILABLE`
 * with Git off or its checkout unavailable, `COMMIT_NOT_FOUND` for any other commit, with one
 * message whatever the reason, so a reader cannot tell a commit elsewhere from an unknown one.
 */
async function openReadableCommit(
  engine: SpecFlowEngine,
  dependencies: Dependencies,
  specId: string,
  sha: string,
  access: CommitReadAccess,
): Promise<{ readonly root: string; readonly directory: string }> {
  const policy = (await readProjectGitPolicy(engine.context)).policy;
  if (!policy.enabled) {
    throw new DocumentError('SPEC_SOURCE_UNAVAILABLE', 'Git is off for this project.', {
      cause: 'git-off',
    });
  }

  const found = await resolveSpecificationForRead(engine, specId);
  if (found.status !== 'available') {
    throw new DocumentError(
      'SPEC_SOURCE_UNAVAILABLE',
      'The checkout of the Specification is unavailable.',
      { cause: 'checkout-unavailable' },
    );
  }

  const readable =
    (access === 'branch' &&
      (await readingRepository(() => isReachableFromHead(found.workspaceRoot, sha)))) ||
    (await isAttemptCommitOf(dependencies, specId, sha));
  if (!readable) {
    throw new DocumentError(
      'COMMIT_NOT_FOUND',
      'The commit is not readable through this Specification.',
    );
  }

  return {
    root: found.workspaceRoot,
    directory: `${SPECIFICATION_ROOT}/active/${found.specification.slug}`,
  };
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
 * A Git failure of a commit-wide read is the repository being unreadable now, with why
 * (`gitFailureCause`: a timeout, the output cap, unexpected output, no repository, no Git, a failed
 * read). A patch's own failure stays with its file (`readCommitFilePatches`).
 */
async function readingRepository<T>(read: () => Promise<T>): Promise<T> {
  try {
    return await read();
  } catch (error) {
    if (error instanceof GitCapabilityError) {
      throw new DocumentError('SPEC_SOURCE_UNAVAILABLE', 'The repository cannot be read.', {
        cause: gitFailureCause(error),
      });
    }

    throw error;
  }
}

/**
 * The manifest of the commit `sha` of the Specification `specId` (`CommitChanges`), readable under
 * `access` (an attempt commit by default). Errors: `DOCUMENT_OPERATION_INVALID` (not a full commit
 * id), `SPEC_NOT_FOUND`, `SPEC_SOURCE_UNAVAILABLE` (`git-version-unsupported` below Git 2.41),
 * `COMMIT_NOT_FOUND` (not readable under `access`, or the object is gone). A file `hidden` names on
 * either path is listed `hidden`.
 */
export async function readCommitChanges(
  engine: SpecFlowEngine,
  dependencies: Dependencies,
  specId: string,
  sha: string,
  hidden: HiddenCommitPaths,
  access: CommitReadAccess = 'attempts',
): Promise<CommitChanges> {
  assertCommitSha(sha);
  const { root, directory } = await openReadableCommit(engine, dependencies, specId, sha, access);

  return readingRepository(async () => {
    await assertCommitReadSupported(root);

    return readCommitManifest(root, sha, directory, await hidden(root));
  });
}

/**
 * The patches of a batch of files of the commit `sha` of the Specification `specId`
 * (`CommitPatches`), readable under `access` as {@link readCommitChanges}. The errors of
 * {@link readCommitChanges}; `DOCUMENT_OPERATION_INVALID` also for a request outside its rules (1
 * to 15 unique files, `full` with exactly one, the manifest's `readKey`), and `COMMIT_READ_STALE`
 * when the repository's read key has changed since. A hidden file is answered `missing`, as an
 * unknown one is.
 */
export async function readCommitPatches(
  engine: SpecFlowEngine,
  dependencies: Dependencies,
  specId: string,
  sha: string,
  request: CommitPatchesRequest,
  hidden: HiddenCommitPaths,
  access: CommitReadAccess = 'attempts',
): Promise<CommitPatches> {
  assertCommitSha(sha);
  assertPatchesRequest(request);
  const { root } = await openReadableCommit(engine, dependencies, specId, sha, access);

  return readingRepository(async () => {
    await assertCommitReadSupported(root);

    return readCommitFilePatches(root, sha, request, await hidden(root));
  });
}
