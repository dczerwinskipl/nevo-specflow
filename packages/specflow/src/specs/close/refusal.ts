import {
  describeCloseRefusal,
  DocumentError,
  type CloseRefusal,
  type CloseRepositoryBlocker,
} from '@nevo/specflow-engine';

import {
  uncommittedChangesLines,
  uncommittedChangesReport,
} from '../../documents/uncommitted-groups';
import { documentRefusalReported } from '../../documents/report';
import { ReportedFailure } from '../../exit-code';
import { setAsideCloseLines } from '../../workflow/present';
import { resumeCommand, specsCommandLine } from './command-line';
import { fileDecisionLines } from './files';
import { integrationTargetMissingLines } from './preview';

/** The Close a refusal is about. */
export interface RefusedClose {
  readonly operationId: string;
  readonly specId?: string;
  /** `--project-root` of this call. */
  readonly projectRoot?: string | undefined;
  /** The command that repeats it, for a refusal the person answers with more options. */
  readonly again: string;
  /** The project's integration branch: the only one `specs branch pull --integration` moves. */
  readonly integrationBranch?: string;
}

/**
 * Prints a refused Close: what stops it, what it names, and the command to continue with. Text goes
 * to stderr; `--json` also prints `{error}` on stdout. The command then fails as reported. Document
 * commits are reported as in every other command. Any other error is left to the caller.
 */
export async function reportingCloseRefusals<T>(
  output: { readonly stdout: (line: string) => void; readonly stderr: (line: string) => void },
  json: boolean | undefined,
  close: RefusedClose,
  body: () => Promise<T>,
): Promise<T> {
  try {
    return await body();
  } catch (error) {
    const refusal = describeCloseRefusal(error);
    if (!refusal) {
      throw error;
    }

    if (error instanceof DocumentError) {
      throw documentRefusalReported(output, json, error, {
        ...(close.specId === undefined ? {} : { specId: close.specId }),
        reason: refusal.reason,
      });
    }

    closeRefusalLines(refusal, close).forEach(output.stderr);
    if (json) {
      const uncommitted = uncommittedChangesReport(
        { blockers: refusal.repository ?? [] },
        close.specId,
      );
      output.stdout(
        JSON.stringify({ error: { ...refusal, ...(uncommitted ? { uncommitted } : {}) } }),
      );
    }

    throw new ReportedFailure(refusal.message, 1);
  }
}

export function closeRefusalLines(refusal: CloseRefusal, close: RefusedClose): string[] {
  const { code, message, detail, repository = [], blockers = [], heldBy } = refusal;

  return [
    message,
    ...repository.flatMap((blocker) => repositoryLines(blocker, close)),
    ...blockers.map((blocker) => blocker.message).filter((text) => text !== message),
    ...(refusal.paths ?? []).map((path) => '  ' + path),
    // Without its title: the message says the same.
    ...setAsideCloseLines(refusal.setAsideWork ?? []).slice(1),
    ...(refusal.worktree ? fileDecisionLines(refusal.worktree, close.again) : []),
    ...(heldBy?.kind === 'close' || refusal.unfinishedMerge
      ? ['Finish it: ' + resumeCommand(heldBy?.operationId ?? close.operationId, close.projectRoot)]
      : []),
    'Details: ' + code + (detail === undefined ? '' : ': ' + detail),
  ];
}

function repositoryLines(
  blocker: CloseRepositoryBlocker,
  { specId, projectRoot, integrationBranch }: RefusedClose,
): string[] {
  switch (blocker.kind) {
    case 'integration-target-missing':
      return integrationTargetMissingLines(blocker);
    case 'uncommitted-changes': {
      const report = uncommittedChangesReport({ blockers: [blocker] }, specId);

      return report ? uncommittedChangesLines(report) : [];
    }

    case 'other-specification-changes':
    case 'merge-conflict':
    case 'ignored-file-in-the-way': {
      const more = blocker.count - blocker.paths.length;

      return [
        ...blocker.paths.map((path) => '  ' + path),
        ...(more > 0 ? [`  and ${more} more`] : []),
      ];
    }

    case 'specification-folder':
      return ['  ' + blocker.path];
    case 'target-behind-upstream':
      return [
        blocker.branch === integrationBranch
          ? 'Pull it: ' + specsCommandLine(projectRoot, 'branch pull --integration')
          : 'Run git pull.',
      ];
    case 'already-merged':
      return specId === undefined
        ? []
        : [
            'Finish it: ' +
              specsCommandLine(
                projectRoot,
                'worktree close',
                specId,
                '--finish-after-external-merge --yes',
              ),
          ];
    default:
      return [];
  }
}
