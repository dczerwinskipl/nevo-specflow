import { useTranslation } from 'react-i18next';
import type { SpecificationWorkSectionContext } from '../../../specs';
import { unknownOutcomeHolds, useSpecificationActions } from '../../../tasks/read-model';
import { useCheckoutGitState } from '../../read-model';
import { CheckoutRepository } from '../../repository/CheckoutRepository';

/**
 * The Overview's Repository block (ADR 0029), in Secondary: the checkout's Git state and the
 * Commit panel. The pull request and View changes appear when the workspace read knows one. While
 * uncommitted files keep a run with an agent waiting, NOW leads with Commit changes… (the checkout
 * blocker), so Commit here is secondary (F7). While an agent attempt's own commit runs (an
 * interrupted attempt's work in progress included, ADR 0036 O5), or while it is not known whether an
 * agent still works in the checkout, Commit waits and says why.
 * Its header links to the Repository screen (branch status, update, history).
 */
export function RepositorySection({ specId, data, actions }: SpecificationWorkSectionContext) {
  const linked = data.repoContext?.linkedPr;
  const { t } = useTranslation();
  const git = useCheckoutGitState(specId).state;
  const nowLeads = git?.waits.runWithAgent === true;
  const unknown = unknownOutcomeHolds(useSpecificationActions(specId).data);
  const pending = git?.attempts.find((attempt) => attempt.state === 'commit-pending');

  return (
    <CheckoutRepository
      specId={specId}
      title={data.title}
      commitEmphasis={nowLeads ? 'secondary' : 'primary'}
      onOpenRepository={actions.openRepository}
      commitHeld={
        unknown
          ? t('git.repository.agentUnknown')
          : pending && t('git.repository.attemptPending', { attempt: pending.attempt })
      }
      commitHeldHint={unknown ? t('git.repository.agentUnknownHint') : undefined}
      {...(linked
        ? { pullRequest: { number: linked.number, onViewChanges: () => actions.openChanges('mr') } }
        : {})}
    />
  );
}
