import type { BranchUpdateBlocker, BranchUpdatePreview } from '@nevo/specflow-contracts/specs';
import { message, type Message } from '../../../i18n/message';

/** What holds an update, as its preview says it. */
export type HeldUpdate = Pick<BranchUpdatePreview, 'blockers' | 'mergedUnknown'>;

/** The files of the checkout without a commit, those of agents too. */
function uncommittedOf({ repository, paths }: BranchUpdateBlocker): number | undefined {
  return repository?.kind === 'uncommitted-changes'
    ? (repository.attempts ?? []).reduce((sum, { count }) => sum + count, repository.count)
    : repository
      ? undefined
      : paths?.length;
}

/**
 * What holds the update and the way on, in the user's language. `undefined`: nothing here knows it,
 * and the Engine's own words are all there is.
 */
export function blockerText(
  blocker: BranchUpdateBlocker,
  { integration, mergedUnknown }: { readonly integration: string; readonly mergedUnknown: boolean },
): readonly Message[] | undefined {
  const { kind, attempts = [], count = 1, branch = integration } = blocker;
  switch (kind) {
    case 'uncommitted-changes': {
      const files = uncommittedOf(blocker);

      return files === undefined
        ? undefined
        : [message('git.branchUpdate.blockerUncommitted', { count: files })];
    }

    case 'agent-turn':
      return [
        blocker.holder?.kind === 'external' && blocker.holder.phase === 'unknown'
          ? message('git.branchUpdate.blocker.agent-outcome-unknown')
          : message('git.branchUpdate.blockerAgent'),
      ];
    case 'document-commits-failed':
      return [message('git.branchUpdate.blockerDocumentsFailed', { count })];
    case 'integration-target-missing':
      return [
        message('git.branchUpdate.notConfigured'),
        message('git.branchUpdate.notConfiguredFix'),
      ];
    case 'integration-branch-not-found':
      return [
        message('git.branchUpdate.missingRef', { integration: branch }),
        message('git.branchUpdate.missingRefFix'),
      ];
    case 'attempt-waiting':
      return [
        message('git.branchUpdate.blocker.attempt-waiting', {
          steps: [...new Set(attempts.map(({ stepTitle }) => stepTitle))].join(', '),
        }),
      ];
    case 'spec-records-changed':
      return [
        message(
          mergedUnknown
            ? 'git.branchUpdate.blocker.spec-records-unknown'
            : 'git.branchUpdate.blocker.spec-records-changed',
          { integration },
        ),
      ];
    case 'not-on-remote':
    case 'on-integration-branch':
    case 'branch-protected':
      return [message(`git.branchUpdate.blocker.${kind}`, { branch })];
    case 'branch-detached':
    case 'operation-in-progress':
    case 'attempt-records-unreadable':
    case 'push-target-differs':
      return [message(`git.branchUpdate.blocker.${kind}`)];
    // Named by the checkout's own state.
    case 'git-operation-in-progress':
    default:
      return undefined;
  }
}
