import type { SpecificationWorkSectionContext } from '../../../specs';
import { isCommitAsked, useCheckoutGitState } from '../../read-model';
import { leftOutOf } from '../../remote/leftOut';
import { PullRequestFact } from '../../change-requests/CurrentPullRequest';
import { useIsWorkFinished, useNextAction } from '../../next-action';
import { openPullOf } from '../../repository/model/model';
import { CheckoutRepository } from '../../repository/CheckoutRepository';

/**
 * The Overview's Repository block (ADR 0029), in Secondary: the checkout's Git state and the
 * Commit panel. The pull request of the branch leads to its checks. While
 * uncommitted files keep a run with an agent waiting, NOW leads with Commit changes… (the checkout
 * blocker), so Commit here is secondary (F7).
 * Its header links to the Repository screen (branch status, update, history).
 */
export function RepositorySection(context: SpecificationWorkSectionContext) {
  return useIsWorkFinished(context.specId) ? (
    <FinishedRepository {...context} />
  ) : (
    <Repository {...context} />
  );
}

/** Beside the next action in Now: with a push to do, neither place says that all is in order. */
function FinishedRepository(context: SpecificationWorkSectionContext) {
  const { next, model } = useNextAction(context.specId);
  const pull = openPullOf(model);
  const unpushed =
    next.kind !== 'push-first'
      ? 0
      : pull
        ? leftOutOf(model.remoteBranch, pull).total
        : model.unpushed.total;

  return (
    <Repository {...context} unpushed={unpushed} doesNowCommit={next.action?.do === 'commit'} />
  );
}

function Repository({
  specId,
  data,
  actions,
  unpushed = 0,
  doesNowCommit = false,
}: SpecificationWorkSectionContext & {
  readonly unpushed?: number;
  /** Now has the same Commit as its next action. */
  readonly doesNowCommit?: boolean;
}) {
  const git = useCheckoutGitState(specId).state;
  const nowLeads = doesNowCommit || (git?.waits.runWithAgent !== undefined && isCommitAsked(git));

  return (
    <CheckoutRepository
      specId={specId}
      title={data.title}
      commitEmphasis={nowLeads ? 'secondary' : 'primary'}
      onOpenRepository={actions.openRepository}
      pullRequest={<PullRequestFact specId={specId} isCiOnly={unpushed > 0} />}
      unpushed={unpushed}
    />
  );
}
