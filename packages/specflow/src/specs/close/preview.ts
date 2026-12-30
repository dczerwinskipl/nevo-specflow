import {
  CloseOperationError,
  closePreviewCheckoutBlocker,
  previewPublicCloseOperation,
  type CloseRepositoryBlocker,
  type IntegrationBranchFact,
  type SpecFlowEngine,
} from '@nevo/specflow-engine';

type PreviewRequest = Parameters<typeof previewPublicCloseOperation>[1];

/** The human line of a Close that archives without Git (Git is off for the project). */
export const ARCHIVED_WITHOUT_GIT =
  'Without Git (Git is off for this project): the Specification is archived in place; nothing is committed or merged.';

/** The human lines of a preview that archives without Git, by the checkout it archives in. */
export function withoutGitLines(checkout: 'primary' | 'linked'): string[] {
  return checkout === 'linked'
    ? [
        ARCHIVED_WITHOUT_GIT,
        'The archive stays uncommitted in the linked worktree: commit it there before closing the worktree with Git on.',
      ]
    : [ARCHIVED_WITHOUT_GIT];
}

/** The human line of a Specification Close whose content was already merged outside SpecFlow. */
export function contentOnTargetLine(targetBranch: string): string {
  return `${targetBranch} already has the content of this branch: only the archive is new, and a merge commit is created.`;
}

/** The human line of a Specification Close in a project that merges through pull requests. */
export function throughPullRequestLine(targetBranch: string): string {
  return `The archive goes into ${targetBranch} through a pull request of its own, which SpecFlow merges once its CI has passed.`;
}

/**
 * `specs close --preview` and `specs worktree close --preview`: the read-only plan, refused with
 * `CLOSE_BLOCKED` exactly where Close would refuse, listing the workflow blockers and the agent
 * Session blocker (`session-turn-running`, by Close's own checkout rule) together.
 */
export async function previewCloseForCli(
  engine: SpecFlowEngine,
  request: PreviewRequest,
  ports: {
    readonly preview?: typeof previewPublicCloseOperation;
    readonly occupancy?: typeof closePreviewCheckoutBlocker;
  } = {},
) {
  const occupancy = await (ports.occupancy ?? closePreviewCheckoutBlocker)(engine, request);
  let plan: Awaited<ReturnType<typeof previewPublicCloseOperation>>;
  try {
    plan = await (ports.preview ?? previewPublicCloseOperation)(engine, request);
  } catch (error) {
    if (occupancy && error instanceof CloseOperationError && error.code === 'CLOSE_BLOCKED') {
      throw new CloseOperationError('CLOSE_BLOCKED', error.message, {
        blockers: [...error.blockers, occupancy],
        explained: error.explained,
      });
    }

    throw error;
  }

  if (occupancy) {
    throw new CloseOperationError('CLOSE_BLOCKED', occupancy.message, {
      blockers: [occupancy],
      explained: true,
    });
  }

  return plan;
}

type MissingTarget = Extract<CloseRepositoryBlocker, { kind: 'integration-target-missing' }>;

const FACT_TEXT: Readonly<Record<IntegrationBranchFact, (remote?: string) => string>> = {
  'remote-default': (remote) => 'default branch of remote ' + (remote ?? 'unknown'),
  'started-from': () => "this worktree's branch started from it",
  'primary-checkout': () => 'checked out in the main folder',
};

/** What closing does with the Specification, by its checkout. */
function closeEffect(blocker: MissingTarget): string {
  return blocker.sourceCheckout === 'primary'
    ? 'Closing archives the Specification directly on the integration branch in the main folder (nothing to merge).'
    : "Closing merges this worktree's branch into the integration branch.";
}

/** What choosing `branch` would do, by the Specification's checkout. */
function choiceEffect(blocker: MissingTarget, branch: string): string {
  return blocker.sourceCheckout === 'primary'
    ? 'archives on ' + branch + ' (main folder; nothing to merge)'
    : 'merges into ' + branch;
}

/**
 * The text of a missing integration branch: why it is missing, what closing does, the candidates
 * with the facts that make them one, and the other local branches. It names facts, never a
 * default: nothing is chosen for the user.
 */
export function integrationTargetMissingLines(blocker: MissingTarget): string[] {
  const lines = [
    'No integration branch is configured: git.integrationTargetBranch in .nevo/config.yaml names none. ' +
      closeEffect(blocker),
  ];
  if (blocker.candidates.length === 0 && blocker.otherBranches.length === 0) {
    lines.push(
      'No local branch can receive it. Create the integration branch in the repository, then preview again.',
    );

    return lines;
  }

  if (blocker.candidates.length > 0) {
    lines.push('Candidates (none is chosen for you):');
    for (const candidate of blocker.candidates) {
      lines.push(
        '  ' +
          candidate.branch +
          ': ' +
          candidate.facts.map((fact) => FACT_TEXT[fact](candidate.remote)).join('; ') +
          '; ' +
          choiceEffect(blocker, candidate.branch),
      );
    }
  }

  if (blocker.otherBranches.length > 0) {
    const more = blocker.otherBranchCount - blocker.otherBranches.length;
    lines.push(
      (blocker.candidates.length > 0 ? 'Other local branches: ' : 'Local branches: ') +
        blocker.otherBranches.join(', ') +
        (more > 0 ? ` and ${more} more` : ''),
    );
  }

  lines.push(
    'Choose the branch, set git.integrationTargetBranch in .nevo/config.yaml, then preview again.',
  );

  return lines;
}
