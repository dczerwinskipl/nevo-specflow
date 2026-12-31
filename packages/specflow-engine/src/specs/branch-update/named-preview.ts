/** What an update of a branch by its name would merge and what stands in its way. No operation does it. */
import type { SpecFlowEngine } from '../../application';
import { gitOperationIn } from '../../version-control/git/unfinished-operation';
import { readUncommittedPaths } from '../../workflow/checkout-git/worktree-changes/git';
import { assertSharedResourcesAvailable } from '../coordination/resources';
import type { MergedFacts } from './merged-changes';
import type { BranchUpdateFrom } from './model';
import {
  blocker,
  claimBlocker,
  compareWithMerged,
  GIT_OPERATION_BLOCKER,
  integrationSource,
  protectionOf,
  shownOf,
  upstreamSource,
  withoutHolder,
  type BranchUpdateBlocker,
  type MergedBranch,
  type ShownAgainstMerged,
} from './preview';
import {
  resolveBranchUpdateTarget,
  resourcesOf,
  type BranchRef,
  type NamedBranchTarget,
} from './target';

/** As {@link BranchUpdatePreview}, without what it says of a Specification. */
export interface BranchPreview extends ShownAgainstMerged {
  readonly branch: string;
  readonly head: string;
  readonly integration?: MergedBranch;
  readonly blockers: readonly BranchUpdateBlocker[];
}

/**
 * The preview for a branch by its name, also one with a Specification: whoever asks by the name learns
 * nothing of it. A pure read.
 */
export async function readBranchPreview(
  engine: SpecFlowEngine,
  ref: Exclude<BranchRef, string>,
  from: BranchUpdateFrom = 'integration',
  readMerged: () => Promise<MergedFacts> = () => Promise.resolve([]),
): Promise<BranchPreview> {
  const target = await resolveBranchUpdateTarget(engine, ref);
  const { name, head } = target.named;
  const [{ integration, blockers }, ofCheckout, claim] = await Promise.all([
    from === 'upstream' ? upstreamSource(target, name) : integrationSource(target, name),
    checkoutBlockers(target),
    claimBlocker(
      () => assertSharedResourcesAvailable(engine.context, resourcesOf(target, name)),
      'update',
    ),
  ]);
  const compared =
    integration?.commit === undefined
      ? undefined
      : await compareWithMerged(
          target,
          head,
          { ...integration, commit: integration.commit },
          from,
          await readMerged(),
          () => Promise.resolve([]),
        );

  return {
    branch: name,
    head,
    ...(integration ? { integration } : {}),
    ...(compared ? shownOf(compared) : {}),
    blockers: [
      ...ofCheckout,
      ...blockers,
      ...protectionOf(target, name),
      ...(claim ? [withoutHolder(claim)] : []),
    ],
  };
}

/** How many files are not committed and never which: that is for who may read them. */
async function checkoutBlockers({
  named: { checkout },
}: NamedBranchTarget): Promise<readonly BranchUpdateBlocker[]> {
  if (checkout === undefined || checkout.worktree.missing) {
    return [];
  }

  const [operation, uncommitted] = await Promise.all([
    gitOperationIn(checkout.root),
    readUncommittedPaths(checkout.root),
  ]);
  const count = uncommitted.tracked.size + uncommitted.untracked.length;

  return [
    ...(operation ? [GIT_OPERATION_BLOCKER] : []),
    ...(count > 0
      ? [
          blocker(
            'uncommitted-changes',
            `${String(count)} uncommitted ${count === 1 ? 'file' : 'files'} in the folder of the branch.`,
            'An update merges into the files there; uncommitted ones would mix with the merge or be overwritten.',
            'Commit or stash them with Git, then update.',
            { count },
          ),
        ]
      : []),
  ];
}
