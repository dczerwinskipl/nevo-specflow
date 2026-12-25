import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { ArtifactContent } from '../ArtifactContent';
import { useArtifactVersion } from '../sessionArtifacts';
import { HtmlPreviewPage } from './HtmlPreview';

/** One version of an artifact at its own address, for a window beside the application. */
export function ArtifactPage({
  artifactId,
  version,
  onVersion,
  onShowInConversation,
}: {
  artifactId: string;
  version: number;
  onVersion: (version: number) => void;
  onShowInConversation: () => void;
}) {
  const { t } = useTranslation();
  const { data } = useArtifactVersion(artifactId, version);
  const title = data?.artifact.title ?? '';
  useEffect(() => {
    if (!title) {
      return undefined;
    }

    const before = document.title;
    document.title = title;

    return () => {
      document.title = before;
    };
  }, [title]);

  return data?.artifact.type === 'html' ? (
    <HtmlPreviewPage
      shown={{ artifactId, version, title }}
      onVersion={onVersion}
      onShowInConversation={onShowInConversation}
    />
  ) : (
    <main className="min-h-dvh bg-surface px-5 py-5">
      <h1 className="sr-only">{title || t('managedSession.artifacts.itemTitle')}</h1>
      <div className="mx-auto max-w-content-standard">
        <ArtifactContent artifactId={artifactId} version={version} title={title} />
      </div>
    </main>
  );
}
