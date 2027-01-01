import { ofBranch } from '../../read-model';
import { openPullOf, type BranchModel } from '../model/model';
import { useSourceFiles } from '../reads/sourceFiles';
import type { PullTotals } from './branchPageState';

/** How much the open pull request changes; `undefined`: there is none, or it cannot be read here. */
export function usePullTotals(model: BranchModel): PullTotals | 'reading' | undefined {
  const range = model.canView ? openPullOf(model)?.range : undefined;
  // The changes beside the page read the same, so both show the same numbers.
  const { totals, isFailed } = useSourceFiles(
    model.ref,
    range && { kind: 'range', ...ofBranch(model.ref), base: range.base, head: range.head },
  );

  return totals ?? (range && !isFailed ? 'reading' : undefined);
}
