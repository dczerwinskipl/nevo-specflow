import { contributeTo, type UiModule } from '../../app/ui-modules/contracts';
import { specificationAttentionItems, specificationWorkSections } from '../specs';
import { RepositorySection } from './contributions/specification-work/RepositorySection';
import { message } from '../../i18n/message';
import { productIcons } from '../../shared/product-icons';

export const gitUiModule: UiModule = {
  id: 'specflow.git',
  contributions: [
    contributeTo(specificationWorkSections, {
      id: 'specflow.git.repository',
      // The current state of the work: directly under Now (owner review 2026-12-01). The block
      // itself renders nothing while Git is off or the Runtime has no checkout.
      slot: 'status',
      // Without a checkout of its own the Git state is of the main folder.
      isVisible: ({ data }) => data.hasCheckout !== false,
      Component: RepositorySection,
    }),
    contributeTo(specificationAttentionItems, {
      id: 'specflow.git.attention',
      getItems: ({ data, actions }) => {
        const source = data.featureAttention?.git;
        if (!source || (source.state === 'unavailable' && source.reason === 'source_unavailable')) {
          return { state: 'unavailable' };
        }

        if (source.state !== 'available') {
          return { state: 'excluded' };
        }

        return source.items.map((item) => ({
          item,
          icon: productIcons.repository,
          action: {
            label:
              item.actionCode === 'git'
                ? message('specification.viewRepository')
                : item.actionLabel,
            onClick: actions.openRepository,
          },
        }));
      },
    }),
  ],
};
