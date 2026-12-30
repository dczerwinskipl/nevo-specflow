import { useTranslation } from 'react-i18next';
import { Button } from '@nevo/ui';
import { productIcons } from '../../../../shared/product-icons';

/** The way to the Workflow inspector beside the title "Now". */
export function WorkflowEntryButton({ onOpen }: { readonly onOpen: () => void }) {
  const { t } = useTranslation();

  return (
    <Button
      variant="ghost"
      size="sm"
      leadingIcon={productIcons.workflowStep}
      onClick={onOpen}
      data-now-workflow-entry=""
    >
      {t('workflowExecution.inspector.open')}
    </Button>
  );
}
