import { useMemo } from 'react';
import { branchEntries, summaryOf } from '../model/branchWork';
import type { ShownRepository } from '../useProjectRepository';

/** The branches with what both reads know of them; the same array while neither changed. */
export function useBranchEntries({ repository, host }: ShownRepository) {
  return useMemo(() => branchEntries(repository, host.data), [repository, host.data]);
}

export function useBranchSummary(page: ShownRepository) {
  const entries = useBranchEntries(page);
  const { total } = page.repository.branches;
  const summary = useMemo(() => summaryOf(entries, total), [entries, total]);

  return { entries, summary };
}
