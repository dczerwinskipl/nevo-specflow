import {
  KEEP_ONLY,
  type PendingCleanup,
  type PublicCloseOperation,
  type PublicWorkspaceCloseOperation,
} from '@nevo/specflow-engine';

import { branchRequestLine, closingLines } from './closing';
import { resumeCommand, specsCommandLine } from './command-line';
import { fileDecisionLines } from './files';

const REASONS: Record<PendingCleanup['reason'], string> = {
  'files-in-use': 'Another program is using it. Close it and try again.',
  'files-need-decision': 'It has files that are not in Git.',
  'worktree-changed': 'It changed after the merge. SpecFlow will not remove it.',
  interrupted: 'Removal was interrupted.',
};

/** What a Close did, for a person. `projectRoot`: `--project-root` of this call. */
export function closeResultLines(
  title: string,
  result: PublicCloseOperation | PublicWorkspaceCloseOperation,
  projectRoot?: string,
): string[] {
  const { operationId, status, cleanup } = result;
  const { closing, branchRequest = closing?.branchRequest } =
    result.kind === 'workspace-close' ? {} : result;

  return [
    ...(cleanup
      ? cleanupLines(cleanup, resumeCommand(operationId, projectRoot))
      : closing
        ? closingLines(title, closing, projectRoot)
        : [`${title}: ${status}`]),
    ...(branchRequest && (cleanup || !closing) ? [branchRequestLine(branchRequest)] : []),
    ...(result.kind === 'workspace-close' ? [] : notMergedLines(result, projectRoot)),
    'Operation ID: ' + operationId,
  ];
}

function notMergedLines(
  { reason, refusal, specId }: PublicCloseOperation,
  projectRoot: string | undefined,
): string[] {
  return reason === 'archived-not-merged'
    ? [
        'Archived, not merged' + (refusal ? ': ' + refusal.message : '.'),
        'Merge it: ' + specsCommandLine(projectRoot, 'worktree close', specId, '--yes'),
      ]
    : [];
}

function cleanupLines({ worktree, reason, files }: PendingCleanup, again: string): string[] {
  const lines = [
    `Closed. The worktree ${worktree} is still on disk.`,
    files?.keepOnly ? KEEP_ONLY[files.keepOnly] : REASONS[reason],
  ];
  if (files) {
    return [...lines, ...fileDecisionLines(files, again)];
  }

  return [
    ...lines,
    ...(reason === 'worktree-changed' ? [] : ['Try again: ' + again]),
    'Keep the worktree: ' + again + ' --keep-worktree',
  ];
}
