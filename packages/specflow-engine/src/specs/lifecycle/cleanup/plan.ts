import { basename } from 'node:path';

import { readWorkspaceSpecification } from '../../repository';
import {
  CloseOperationError,
  type CloseJournal,
  type ClosePlan,
  type GitClosePlan,
} from '../model';

/** The folders, each ending with `/`, of the Specifications a Close is for, active or archived. */
export function specificationFolders(
  plan: Pick<ClosePlan, 'slug' | 'occupants'>,
): readonly string[] {
  return (plan.occupants ?? [plan]).flatMap(({ slug }) => [
    'specs/active/' + slug + '/',
    'specs/archive/' + slug + '/',
  ]);
}

/** Below `.nevo/local/closed/`: the key of the Specification, or the folder of a shared worktree. */
export async function closedFolderName(plan: GitClosePlan): Promise<string> {
  const name =
    plan.kind === 'workspace-close'
      ? basename(plan.source.root)
      : ((await readWorkspaceSpecification(plan.source.root, plan.specId)).key ?? plan.slug);

  return name.replace(/[^\p{L}\p{N}_-]+/gu, '-');
}

export function isClosedFolderName(value: unknown): value is string {
  return typeof value === 'string' && /^[\p{L}\p{N}_-]{1,255}$/u.test(value);
}

/** The Close of a linked worktree; one with Git off removes nothing. */
export function gitPlanOf({ plan }: CloseJournal): GitClosePlan {
  if (plan.gitOff) {
    throw new CloseOperationError('CLOSE_CONFLICT', 'A Close without Git removes no worktree.');
  }

  return plan;
}
