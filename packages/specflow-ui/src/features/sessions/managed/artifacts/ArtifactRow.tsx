import { useTranslation } from 'react-i18next';
import type { SessionArtifact } from '@nevo/specflow-contracts/sessions';
import { ContextNavigationRow } from '../context/ContextNavigationRow';
import { artifactIcon } from './artifactIcon';
import { artifactTime } from './artifactTime';

/** One artifact, one row: its name, its latest version, when that was published and who made a photograph. */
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
      icon={artifactIcon(artifact.type)}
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
        ...(artifact.credit ? [artifact.credit.author, artifact.credit.licence] : []),
        ...(source ? [t('managedSession.artifacts.fromSession', { title: source })] : []),
      ].join(' · ')}
      onClick={onOpen}
    />
  );
}
