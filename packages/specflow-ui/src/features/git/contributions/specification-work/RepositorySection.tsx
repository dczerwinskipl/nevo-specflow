import type { SpecificationWorkSectionContext } from '../../../specs';
import { isCommitAsked, useCheckoutGitState } from '../../read-model';
import { PullRequestFact } from '../../change-requests/CurrentPullRequest';
import { CheckoutRepository } from '../../repository/CheckoutRepository';

/**
 * The Overview's Repository block (ADR 0029), in Secondary: the checkout's Git state and the
 * Commit panel. The pull request of the branch leads to its checks. While
 * uncommitted files keep a run with an agent waiting, NOW leads with Commit changes… (the checkout
 * blocker), so Commit here is secondary (F7).
 * Its header links to the Repository screen (branch status, update, history).
 */
export function RepositorySection({ specId, data, actions }: SpecificationWorkSectionContext) {
  const git = useCheckoutGitState(specId).state;
  const nowLeads = git?.waits.runWithAgent !== undefined && isCommitAsked(git);

  return (
    <CheckoutRepository
      specId={specId}
      title={data.title}
      commitEmphasis={nowLeads ? 'secondary' : 'primary'}
      onOpenRepository={actions.openRepository}
      pullRequest={<PullRequestFact specId={specId} />}
    />
  );
}
