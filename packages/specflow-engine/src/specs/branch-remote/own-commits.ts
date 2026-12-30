import { withScratchObjects } from '../../git/scratch-objects';
import { KEEP_ADDED_FILES_IN_PLACE } from '../../version-control/git/integration-scratch';
import { simulateMerge } from '../../version-control/git/simulated-merge';
import { containsCommit, gitRead, hasHead, type MergedChange } from '../branch-update';

/** The commits a local branch has and the remote's has not. */
export interface OwnCommits {
  readonly root: string;
  readonly from: string;
  readonly to: string;
}

interface Commit {
  readonly id: string;
  readonly tree: string;
  readonly parents: readonly string[];
}

const lines = (text: string): string[] => text.split('\n').filter(Boolean);

/**
 * The branches here and on `remote` that have one of the commits, without `branch` itself: what the
 * host is asked about. A commit whose branch is gone everywhere finds none and stays without proof.
 */
export async function branchesWithOwnCommits(
  { root, from, to }: OwnCommits,
  { branch, remote }: { readonly branch: string; readonly remote: string },
): Promise<readonly string[]> {
  const commits = lines(await gitRead(root, ['rev-list', from, '--not', to]));
  const local = 'refs/heads/';
  const published = `refs/remotes/${remote}/`;
  const refs = lines(
    await gitRead(root, [
      'for-each-ref',
      '--format=%(refname)',
      ...commits.map((commit) => `--contains=${commit}`),
      local,
      published,
    ]),
  );
  const names = refs.map((ref) => ref.slice((ref.startsWith(local) ? local : published).length));

  return [...new Set(names)].filter((name) => name !== branch && name !== 'HEAD');
}

/** The merged change requests that can prove something: into `branch`, and `to` has them. */
export async function changesIn(
  { root, to }: Pick<OwnCommits, 'root' | 'to'>,
  branch: string,
  merged: readonly MergedChange[],
): Promise<readonly MergedChange[]> {
  const changes: MergedChange[] = [];
  for (const change of merged) {
    if (change.base === branch && (await containsCommit(root, to, change.mergeCommit))) {
      changes.push(change);
    }
  }

  return changes;
}

/**
 * How many of the commits would be lost with them: those without a proof that `to` has their work.
 * There are two proofs. A merged change request brought the commit: it is in the history of the head
 * the host merged. Or the commit is a merge of proved ones that changed nothing by hand: Git makes the
 * same files of its two parents. A message, a patch or a tree that looks the same proves nothing.
 */
export async function countUnprovenCommits(
  { root, from, to }: OwnCommits,
  changes: readonly MergedChange[],
): Promise<number> {
  const commits: Commit[] = lines(
    await gitRead(root, [
      'log',
      '--reverse',
      '--topo-order',
      '--format=%H %T %P',
      from,
      '--not',
      to,
    ]),
  ).map((line) => {
    const [id = '', tree = '', ...parents] = line.trim().split(' ');

    return { id, tree, parents };
  });
  const heads: string[] = [];
  for (const change of changes) {
    if (await hasHead(root, change)) {
      heads.push(change.headCommit);
    }
  }

  const merged = new Set(
    heads.length === 0 ? [] : lines(await gitRead(root, ['rev-list', ...heads, '--not', to])),
  );
  const unproven = new Set<string>();
  // Parents first: an unproven parent makes every merge of it unproven.
  await withScratchObjects(root, async () => {
    for (const commit of commits) {
      if (
        !merged.has(commit.id) &&
        (commit.parents.some((parent) => unproven.has(parent)) ||
          !(await isCleanMerge(root, commit)))
      ) {
        unproven.add(commit.id);
      }
    }
  });

  return unproven.size;
}

/** Whether Git makes exactly this commit of its two parents, as a merge by hand or by a Close does. */
async function isCleanMerge(root: string, { tree, parents }: Commit): Promise<boolean> {
  const [ours, theirs] = parents;
  if (ours === undefined || theirs === undefined || parents.length > 2) {
    return false;
  }

  for (const settings of [[], KEEP_ADDED_FILES_IN_PLACE]) {
    const merge = await simulateMerge(root, { ours, theirs }, { settings });
    if (!('failed' in merge) && merge.isClean && merge.tree === tree) {
      return true;
    }
  }

  return false;
}
