import { ArrowLeft } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { NavigationRow } from '@nevo/ui';
import { openSpecificationViews, type OpenSpecification } from './openSpecification';
import { useReturnToSpecification } from './useOpenSpecification';

/** In place of the Specification's views: back to the screen that was open. */
export function ReturnToSpecificationRow({ open }: { open: OpenSpecification }) {
  const { t } = useTranslation();
  const link = useReturnToSpecification(open);

  return (
    <NavigationRow
      selectionTreatment="surface"
      icon={ArrowLeft}
      label={t('navigation.backTo', { parent: t(openSpecificationViews[open.view]) })}
      renderLink={(children, className) => (
        <a {...link} className={className}>
          {children}
        </a>
      )}
    />
  );
}
