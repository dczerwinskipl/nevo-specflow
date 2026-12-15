import { useContext } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert, Button } from '@nevo/ui';
import { DocumentAuthoringContext } from './useDocumentAuthoring';

/** Workspace-owned recovery remains reachable without an eligible open document. */
export function DocumentAuthoringRecovery() {
  const operation = useContext(DocumentAuthoringContext);
  const { t } = useTranslation();
  if (!operation?.request || operation.error === undefined) {
    return null;
  }

  return (
    <Alert role="alert" tone="attention" title={t('documents.authoring.unknown')}>
      <Button
        size="sm"
        variant="secondary"
        disabled={operation.running}
        onClick={() => void operation.resume()}
      >
        {t('documents.authoring.reconcile')}
      </Button>
    </Alert>
  );
}
