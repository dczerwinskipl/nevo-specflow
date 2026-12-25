import { useTranslation } from 'react-i18next';
import type { SessionArtifact } from '@nevo/specflow-contracts/sessions';
import { productIcons } from '../../../../shared/product-icons';
import { ContextNavigationRow } from '../context/ContextNavigationRow';
import { artifactTime } from './artifactTime';

/** One artifact, one row: its name, its latest version and when that was published. */
export function ArtifactRow({
  artifact,
  onOpen,
}: {
  artifact: SessionArtifact;
  onOpen: () => void;
}) {
  const { t, i18n } = useTranslation();
  const source = artifact.sourceSession?.title;

  return (
    <ContextNavigationRow
      icon={artifact.type === 'image' ? 'image' : productIcons.artifacts}
      label={
        <span className="line-clamp-2" title={artifact.title}>
          {artifact.title}
        </span>
      }
      secondary={[
        ...(artifact.version > 1
          ? [t('managedSession.artifacts.version', { version: artifact.version })]
          : []),
        artifactTime(t, artifact.createdAt, i18n.language),
        ...(source ? [t('managedSession.artifacts.fromSession', { title: source })] : []),
      ].join(' · ')}
      onClick={onOpen}
    />
  );
}
