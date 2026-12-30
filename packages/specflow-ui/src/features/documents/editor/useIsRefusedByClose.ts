import { apiErrorCode } from '../../../shared/http/apiErrorCode';
import { useIsClosed } from '../../tasks/read-model';
import type { DocumentEditorSession } from './DocumentEditorProvider';

/**
 * The document was not saved because its Specification was closed meanwhile. The refused save says so,
 * and nothing beside it says once more why the document cannot be changed.
 */
export function useIsRefusedByClose(
  session: Pick<DocumentEditorSession, 'specId' | 'saveError'> | null,
): boolean {
  const isClosed = useIsClosed(session?.specId ?? '');
  const code = apiErrorCode(session?.saveError);

  // Refused while the Close went on, which has ended since.
  return code === 'SPEC_ARCHIVED' || (code === 'SPEC_BUSY' && isClosed);
}
