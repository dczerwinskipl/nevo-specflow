import { useContext } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert, Button } from '@nevo/ui';
import { DocumentTypeContext } from './useDocumentRetype';

/** Workspace-owned recovery remains reachable without an eligible open document. */
export function DocumentTypeRecovery() {
  const operation = useContext(DocumentTypeContext);
  const { t } = useTranslation();
  if (!operation?.request || operation.error === undefined) {
    return null;
  }

  return (
    <Alert role="alert" tone="attention" title={t('documents.retype.unknown')}>
      <Button
        size="sm"
        variant="secondary"
        disabled={operation.running}
        onClick={() => void operation.resume()}
      >
        {t('documents.retype.reconcile')}
      </Button>
    </Alert>
  );
}
