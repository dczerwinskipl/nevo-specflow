import type { AgentAttemptWork } from '@nevo/specflow-contracts/workflow';

/** SpecFlow's own records (execution state, the Task index, a manifest): never the agent's work. */
const SPECFLOW_RECORD =
  /(?:^|\/)(?:\.execution\/|tasks\/index\.yaml$|specification\.yaml$|task\.yaml$)/u;

/**
 * The files the take-over dialog names as the agent's work (B2): its documents and other files by
 * the attempt's change classification, never SpecFlow's own records (`changes.state`); without a
 * classification, the same records are left out by their paths.
 */
export function agentWorkPaths(
  work: Pick<AgentAttemptWork, 'documents' | 'mixed' | 'changes'>,
  filePaths: readonly string[],
): readonly string[] {
  const records = new Set(work.changes?.state ?? []);

  return [...new Set([...work.documents, ...work.mixed, ...filePaths])].filter(
    (path) => !records.has(path) && !SPECFLOW_RECORD.test(path),
  );
}
