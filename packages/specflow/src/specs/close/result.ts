import type {
  PendingCleanup,
  PublicCloseOperation,
  PublicCloseStatus,
} from '@nevo/specflow-engine';

import { fileDecisionLines } from './files';
import { resumeCommand } from './refusal';

const REASONS: Record<PendingCleanup['reason'], string> = {
  'files-in-use': 'Another program is using it. Close it and try again.',
  'files-need-decision': 'It has files that are not in Git.',
  'worktree-changed': 'It changed after the merge. SpecFlow will not remove it.',
  interrupted: 'Removal was interrupted.',
};

/** What a Close did, for a person. */
export function closeResultLines(
  title: string,
  result: {
    readonly operationId: string;
    readonly status: PublicCloseStatus;
    readonly cleanup?: PendingCleanup;
    readonly refusal?: PublicCloseOperation['refusal'];
  },
): string[] {
  const { operationId, status, cleanup, refusal } = result;

  return [
    ...(cleanup ? cleanupLines(cleanup, resumeCommand(operationId)) : [`${title}: ${status}`]),
    ...(refusal
      ? ['Archived, not merged: ' + refusal.message, 'Try again: ' + resumeCommand(operationId)]
      : []),
    'Operation ID: ' + operationId,
  ];
}

function cleanupLines({ worktree, reason, files }: PendingCleanup, again: string): string[] {
  const lines = [`Closed. The worktree ${worktree} is still on disk.`, REASONS[reason]];
  if (files) {
    return [...lines, ...fileDecisionLines(files, again)];
  }

  return [
    ...lines,
    ...(reason === 'worktree-changed' ? [] : ['Try again: ' + again]),
    'Keep the worktree: ' + again + ' --keep-worktree',
  ];
}
