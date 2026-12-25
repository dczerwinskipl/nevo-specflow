import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import type { IconGlyph } from '@nevo/ui';
import { copyText } from '../../../../../shared/clipboard/copyText';
import { useNotify } from '../../../../../shared/notifications/notifications';
import type { ShownArtifact } from '../artifactsPanel';
import { useSessionArtifacts } from '../sessionArtifacts';

type Version = Pick<ShownArtifact, 'artifactId' | 'version'>;

/** The address of a version as a page of the application (`artifactPageRoute`). */
export const artifactPagePath = (sessionId: string, { artifactId, version }: Version) =>
  `/sessions/${encodeURIComponent(sessionId)}/artifacts/${encodeURIComponent(artifactId)}/${String(version)}`;

export interface HtmlAction {
  readonly id: 'window' | 'link' | 'download';
  readonly label: string;
  readonly icon: IconGlyph;
  readonly run: () => void;
}

/** What can be done with an HTML version wherever it is shown. */
export function useHtmlActions(shown: Version | undefined): readonly HtmlAction[] {
  const { t } = useTranslation();
  const notify = useNotify();
  const artifacts = useSessionArtifacts();
  const { artifactId, version } = shown ?? {};

  return useMemo(() => {
    if (!artifacts || artifactId === undefined || version === undefined) {
      return [];
    }

    const { api, sessionId } = artifacts;
    const path = artifactPagePath(sessionId, { artifactId, version });

    return [
      {
        id: 'window',
        label: t('managedSession.artifacts.openWindow'),
        icon: 'open-full',
        run: () => void window.open(path, '_blank', 'noopener'),
      },
      {
        id: 'link',
        label: t('managedSession.artifacts.copyLink'),
        icon: 'show-path',
        run: () =>
          void copyText(new URL(path, window.location.origin).href).then((copied) =>
            notify(t(`managedSession.artifacts.${copied ? 'linkCopied' : 'copyFailed'}`)),
          ),
      },
      {
        id: 'download',
        label: t('managedSession.artifacts.download'),
        icon: 'download',
        run: () => {
          const link = document.createElement('a');
          link.href = api.exportUrl(sessionId, artifactId, version);
          // The Runtime names the file.
          link.download = '';
          link.click();
        },
      },
    ];
  }, [artifacts, artifactId, version, notify, t]);
}
