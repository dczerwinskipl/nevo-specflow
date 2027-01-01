import type { SpecFlowEngine } from '../../../application';
import { openVersionControl } from '../../../version-control';
import { remoteBranchRef } from '../../../version-control/git/refs';
import type { RemoteFailure, RemotePushResult } from '../../../version-control/remote/port';
import { fetchProjectRemote, type RepositoryRemoteState } from '../../branch-remote';
import { containsCommit, resolveCommit } from '../../branch-update';
import { mergeBase } from '../../branch-update/git';
import type { CloseArchiveRequest, GitClosePlan } from '../model';
import { isSourceUnchanged } from './admission';
import { keepArchiveCommit, releaseArchiveCommit } from './archive-ref';
import {
  commitArchive,
  findArchiveOnMain,
  holdsOnlyArchive,
  readArchiveOnMain,
  type ArchiveOnMain,
  type JudgedHeads,
} from './archive-tree';

/** What Git here and on the remote does for one closing. No checkout, index or local branch changes. */
export interface ClosingRepository {
  /** The remote as of now. */
  fetch(): Promise<Fetched>;
  /** Whether the worktree is as it was when the archive was made from it. */
  isSourceUnchanged(): Promise<boolean>;
  /** What the integration branch has of the Specification at its commit `main`. */
  onMain(main: string): Promise<ArchiveOnMain>;
  /** The commit with which `main` got the archive since the closing started. */
  findArchive(main: string): Promise<string | undefined>;
  contains(head: string, commit: string): Promise<boolean>;
  /** Makes the commit that archives on `base`, going forward from `previous`; again gives the same. */
  prepare(on: { readonly base: string; readonly previous?: string }): Promise<string>;
  keep(commit: string): Promise<void>;
  release(): Promise<void>;
  /** Whether merging `head` into `main` archives the Specification and does nothing else. */
  holdsOnlyArchive(heads: JudgedHeads): Promise<boolean>;
  /** The same for `main` as it was when `head` last took it in. */
  heldOnlyArchive(heads: JudgedHeads): Promise<boolean>;
  push(
    commit: string,
  ): Promise<RemotePushResult | { readonly kind: 'refused'; readonly by: 'other-repository' }>;
}

export type Fetched =
  | {
      readonly ok: true;
      /** The integration branch. */
      readonly main: string;
      /** The branch of the archive; absent when the remote does not have it. */
      readonly head?: string;
    }
  | {
      readonly ok: false;
      readonly reason: RemoteFailure['kind'] | 'no-remote' | 'no-integration-branch';
    };

export function closingRepository(
  engine: SpecFlowEngine,
  plan: GitClosePlan,
  request: CloseArchiveRequest,
): ClosingRepository {
  // The archive is made and pushed in the worktree. Everything else needs only the commits and refs,
  // which the main folder has too, so a merged Close completes after somebody deleted the worktree.
  const { root: worktree, head: worked } = plan.source;
  const root = engine.context.project.homeRoot;
  const { operationId, slug } = plan;
  const { archiveTree, since, startedAt, branch, activeFiles } = request;
  const archive = { slug, archiveTree };
  const { remote } = openVersionControl(engine);

  return {
    fetch: async () => fetchedOf(await fetchProjectRemote(engine, { fresh: true })),
    isSourceUnchanged: () => isSourceUnchanged(plan, activeFiles),
    onMain: (main) => readArchiveOnMain(root, archive, { main, head: worked }),
    findArchive: (main) => findArchiveOnMain(root, archive, { main, since }),
    contains: (head, commit) => containsCommit(root, head, commit),
    prepare: (on) => commitArchive(worktree, archive, { operationId, startedAt, ...on }),
    keep: (commit) => keepArchiveCommit(worktree, operationId, commit),
    release: () => releaseArchiveCommit(root, operationId),
    holdsOnlyArchive: (heads) => holdsOnlyArchive(root, archive, heads),
    heldOnlyArchive: async (heads) => {
      const base = await mergeBase(root, heads.main, heads.head);

      return base !== undefined && holdsOnlyArchive(root, archive, { ...heads, main: base });
    },
    push: async (commit) => {
      const to = await remote.describe(root, plan.targetBranch);
      if (to === undefined) {
        return { kind: 'failed', failure: { kind: 'other', detail: 'There is no remote.' } };
      }

      return (await remote.pushesElsewhere(worktree, to))
        ? { kind: 'refused', by: 'other-repository' }
        : remote.push(worktree, to, { commit, branch });
    },
  };

  async function fetchedOf(state: RepositoryRemoteState): Promise<Fetched> {
    if (state.remote === null) {
      return { ok: false, reason: 'no-remote' };
    }

    const failure = state.fetch?.failure;
    if (failure !== undefined) {
      return { ok: false, reason: failure.kind };
    }

    const { name } = state.remote;
    const [main, head] = await Promise.all([
      resolveCommit(root, remoteBranchRef(name, plan.targetBranch!)),
      resolveCommit(root, remoteBranchRef(name, branch)),
    ]);

    return main === undefined
      ? { ok: false, reason: 'no-integration-branch' }
      : { ok: true, main, ...(head !== undefined ? { head } : {}) };
  }
}
