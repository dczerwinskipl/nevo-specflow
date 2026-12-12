import type { SpecificationWorkSectionContext } from '../../../specs';
import { useCheckoutGitState } from '../../read-model';
import { CheckoutRepository } from '../../repository/CheckoutRepository';

/**
 * The Overview's Repository block (ADR 0029), in Secondary: the checkout's Git state and the
 * Commit panel. The pull request and View changes appear when the workspace read knows one. While
 * uncommitted files keep a run with an agent waiting, NOW leads with Commit changes… (the checkout
 * blocker), so Commit here is secondary (F7).
 */
export function RepositorySection({ specId, data, actions }: SpecificationWorkSectionContext) {
  const linked = data.repoContext?.linkedPr;
  const nowLeads = useCheckoutGitState(specId).state?.waits.runWithAgent === true;

  return (
    <CheckoutRepository
      specId={specId}
      title={data.title}
      commitEmphasis={nowLeads ? 'secondary' : 'primary'}
      {...(linked
        ? { pullRequest: { number: linked.number, onViewChanges: () => actions.openChanges('mr') } }
        : {})}
    />
  );
}
