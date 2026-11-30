import type { SpecificationWorkSectionContext } from '../../../specs';
import { CheckoutRepository } from '../../repository/CheckoutRepository';

/**
 * The Overview's Repository block (ADR 0028): the checkout's Git state and the Commit panel. The
 * pull request and View changes appear when the workspace read knows one.
 */
export function RepositorySection({ specId, data, actions }: SpecificationWorkSectionContext) {
  const linked = data.repoContext?.linkedPr;

  return (
    <CheckoutRepository
      specId={specId}
      title={data.title}
      {...(linked
        ? { pullRequest: { number: linked.number, onViewChanges: () => actions.openChanges('mr') } }
        : {})}
    />
  );
}
