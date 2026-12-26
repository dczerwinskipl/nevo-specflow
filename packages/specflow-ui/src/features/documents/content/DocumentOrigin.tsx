import { useTranslation } from 'react-i18next';
import { Link } from '@nevo/ui';
import type { DocumentOrigin as Origin } from '@nevo/specflow-contracts/documents';
import { parseArtifactAddress } from '@nevo/specflow-contracts/sessions';
import { artifactPagePath } from '../../sessions';

/**
 * The artifact version the document was made from, while its content still is that version. The
 * Session may be gone: the page of the artifact then says that it is not available.
 */
export function DocumentOrigin({ origin }: { origin: Origin }) {
  const { t } = useTranslation();
  const artifact = parseArtifactAddress(origin.ref);

  return artifact ? (
    <p className="text-body-sm text-content-muted">
      {t('documents.origin.artifact', { version: artifact.version })}{' '}
      <Link
        href={artifactPagePath(origin.sessionId, artifact)}
        rel="noopener noreferrer"
        target="_blank"
      >
        {t('documents.origin.showInSession')}
      </Link>
    </p>
  ) : null;
}
