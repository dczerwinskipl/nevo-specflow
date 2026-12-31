import type { SpecFlowEngine } from '../../application';
import {
  attachedBranch,
  resolveBranchUpdateTarget,
  resolveCommit,
  type BranchRef,
  type BranchTarget,
} from '../branch-update';

/** The branch a request to write names, and its commit, as the caller saw them. */
export interface SeenBranch {
  /** Whose branch it is; absent: it is taken by its name, whoever made it. */
  readonly specId?: string;
  readonly branch: string;
  readonly head: string;
}

export const refOf = ({ specId, branch }: Pick<SeenBranch, 'specId' | 'branch'>): BranchRef =>
  specId ?? { branch };

/** A target as it is now. One by its name is resolved anew: its commit and its checkout can change. */
export const targetNow = (engine: SpecFlowEngine, target: BranchTarget): Promise<BranchTarget> =>
  target.named
    ? resolveBranchUpdateTarget(engine, { branch: target.named.name })
    : Promise.resolve(target);

/** What a write goes by. The caller holds the control lock and compares it with what was seen. */
export async function readBranchNow(
  engine: SpecFlowEngine,
  resolved: BranchTarget,
): Promise<{
  readonly target: BranchTarget;
  /** Absent: HEAD of the checkout is on no branch. */
  readonly branch: string | undefined;
  readonly commit: string | undefined;
}> {
  const target = await targetNow(engine, resolved);
  if (target.named) {
    return { target, branch: target.named.name, commit: target.named.head };
  }

  const { root } = target;
  const [branch, commit] = await Promise.all([attachedBranch(root), resolveCommit(root, 'HEAD')]);

  return { target, branch, commit };
}
