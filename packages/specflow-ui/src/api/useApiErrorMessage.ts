import { useTranslation } from 'react-i18next';
import type { ApiError } from './ApiError';

/**
 * User-facing copy of a classified failure: chosen by kind, or by code where the person can act on
 * the cause; never taken from the server.
 */
export function useApiErrorMessage(error: ApiError): { title: string; description: string } {
  const { t } = useTranslation();

  if (error.code === 'WORKFLOW_STATE_CORRUPT') {
    return {
      title: t('apiErrors.workflowStateCorrupt.title'),
      description: t('apiErrors.workflowStateCorrupt.description'),
    };
  }

  return {
    title: t(`apiErrors.kind.${error.kind}.title`),
    description: t(`apiErrors.kind.${error.kind}.description`),
  };
}
