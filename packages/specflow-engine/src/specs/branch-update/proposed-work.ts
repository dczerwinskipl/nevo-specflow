/** Whether the integration branch has everything a change request proposes. */
import type { SpecFlowEngine } from '../../application';
import { withScratchObjects } from '../../git/scratch-objects';
import { runBranchRead } from '../branch-read';
import { resolveIntegrationBranch } from '../integration-branch';
import { COMPARING, compareOnce, mergeOf } from './comparison';
import {
  changedPaths,
  gitRead,
  isAncestor,
  isObjectId,
  mergeBase,
  resolveCommit,
  treeOf,
} from './git';
import { mergeByLines } from './merge-by-lines';
import type { MergedFacts } from './merged-change';
import { resolveBranchUpdateTarget, type BranchRef } from './target';

/** An open change request as the Git host has it. */
export interface ProposedWork {
  readonly base: string;
  /** A commit of `base` at the host. */
  readonly baseCommit: string;
  readonly headCommit: string;
}

export type IntegratedWork =
  | {
      readonly state: 'integrated';
      /** The one of the change request that this was confirmed for. */
      readonly headCommit: string;
      /** The commit of the integration branch on the remote that has the work. */
      readonly tip: string;
      /** Commits of the local branch that neither the change request nor the integration branch has. */
      readonly localCommits: number;
    }
  | {
      readonly state: 'not-integrated';
      readonly reason:
        /** It proposes the work to another branch. */
        | 'other-base'
        /** It proposes no change of a file. */
        | 'empty'
        /** The integration branch lacks some of the work, or has it no longer. */
        | 'work-missing'
        /**
         * A commit is not here, Git cannot compare them, or the integration branch changed the same files
         * since and may have taken the work back.
         */
        | 'unknown';
    };

const not = (
  reason: Extract<IntegratedWork, { state: 'not-integrated' }>['reason'],
): IntegratedWork => ({ state: 'not-integrated', reason });

/**
 * Confirms it for the commit the host has, against the integration branch on the remote as of the last
 * fetch. Two things have to hold. The comparison of a branch with that commit calls its work integrated, so
 * that work which was merged and taken back is found. And a merge of the commit changes nothing, or the
 * integration branch has the commit and every file of the work as the commit has it. The local branch
 * decides nothing. `merged`: the merged change requests of the branch. A pure read without network.
 */
export function readProposedWork(
  engine: SpecFlowEngine,
  ref: Exclude<BranchRef, string>,
  { base, baseCommit, headCommit: head }: ProposedWork,
  merged: MergedFacts,
): Promise<IntegratedWork> {
  return runBranchRead(async () => {
    const { root, integration, policy, named } = await resolveBranchUpdateTarget(engine, ref);
    if ('missing' in integration || base !== integration.branch) {
      return not('other-base');
    }

    const { commit: tip, remote } = await resolveIntegrationBranch(root, integration, policy);
    const isHere = async (commit: string) =>
      isObjectId(commit) && (await resolveCommit(root, commit)) !== undefined;
    if (
      // Only what everybody can see counts.
      remote === undefined ||
      tip === undefined ||
      !(await isHere(head)) ||
      !(await isHere(baseCommit))
    ) {
      return not('unknown');
    }

    const start = await startOf(root, head, baseCommit);
    const proposed = start === undefined ? [] : await changedPaths(root, start, head);
    if (start === undefined) {
      return not('unknown');
    }

    if (proposed.length === 0) {
      return not('empty');
    }

    const compared = await compareOnce({
      root,
      head,
      integration: { branch: integration.branch, commit: tip },
      merged,
      recordDirectories: [],
      archived: false,
    });
    if (compared.integration.state !== 'integrated') {
      return not(compared.integration.state === 'unknown' ? 'unknown' : 'work-missing');
    }

    if (!(await hasAll(root, { head, tip, start }, proposed))) {
      return not('unknown');
    }

    const local = await gitRead(root, ['rev-list', '--count', named.head, `^${head}`, `^${tip}`]);

    return { state: 'integrated', headCommit: head, tip, localCommits: Number(local.trim()) };
  });
}

/** The commit the work starts from. */
async function startOf(root: string, head: string, base: string): Promise<string | undefined> {
  // A base that has the commit already is compared as it was before the merge that brought it.
  const merge = await mergeOf(root, head, base);

  return mergeBase(root, merge === undefined ? base : `${merge}^`, head);
}

async function hasAll(
  root: string,
  { head, tip, start }: { readonly head: string; readonly tip: string; readonly start: string },
  proposed: readonly string[],
): Promise<boolean> {
  if (await isAncestor(root, head, tip)) {
    // A merge shows nothing any more, also when the work was taken back.
    const later = new Set(await changedPaths(root, head, tip));

    return !proposed.some((path) => later.has(path));
  }

  const [merge, tree] = await Promise.all([
    withScratchObjects(
      root,
      () => mergeByLines(root, { ours: tip, theirs: head }, { base: start }),
      COMPARING,
    ),
    treeOf(root, tip),
  ]);

  return merge !== undefined && !('failed' in merge) && merge.isClean && merge.tree === tree;
}
