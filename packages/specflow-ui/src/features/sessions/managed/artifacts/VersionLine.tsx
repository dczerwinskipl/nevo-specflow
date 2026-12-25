import { useTranslation } from 'react-i18next';
import { Icon, Menu, MenuContent, MenuRadioGroup, MenuRadioItem, MenuTrigger } from '@nevo/ui';
import { TextAction } from '../../../../shared/actions/TextAction';
import type { ShownArtifact } from './artifactsPanel';
import { artifactTime } from './artifactTime';
import { useArtifactVersion, useLatestVersion } from './sessionArtifacts';

/**
 * A menu that opens over an artifact, which has colours of its own: a white screen under a dark
 * translucent menu would make its items unreadable.
 */
export const menuOverArtifactClassName = 'bg-surface-raised!';

/** The version shown, the way to every other, and a newer one that waits. */
export function VersionLine({
  shown,
  onVersion,
}: {
  shown: ShownArtifact;
  onVersion: (version: number) => void;
}) {
  const { t, i18n } = useTranslation();
  const own = useArtifactVersion(shown.artifactId, shown.version).data;
  const latest = useLatestVersion(shown.artifactId, own?.versions[0]?.version ?? shown.version);
  // The versions as the newest one lists them: an older read does not know the later ones.
  const versions = useArtifactVersion(shown.artifactId, latest).data?.versions ?? own?.versions;
  if (latest === 1) {
    return null;
  }

  return (
    <span className="flex min-w-0 shrink-0 items-center gap-3">
      <Menu>
        <MenuTrigger asChild>
          <button
            type="button"
            className="relative flex min-h-6 w-fit shrink-0 cursor-pointer items-center gap-1 rounded-control-inline text-body-sm text-content-secondary after:absolute after:left-0 after:top-1/2 after:h-[max(100%,var(--target-size))] after:w-full after:-translate-y-1/2 after:content-[''] hover:text-content-primary focus-visible:outline-2 focus-visible:outline-focus-ring"
          >
            {t('managedSession.artifacts.version', { version: shown.version })}
            <Icon name="chevron-down" size="sm" aria-hidden="true" />
          </button>
        </MenuTrigger>
        <MenuContent
          align="start"
          aria-label={t('managedSession.artifacts.versions')}
          className={menuOverArtifactClassName}
        >
          <MenuRadioGroup
            value={String(shown.version)}
            onValueChange={(version) => onVersion(Number(version))}
          >
            {(versions ?? []).map((item) => (
              <MenuRadioItem key={item.version} value={String(item.version)}>
                {t('managedSession.artifacts.version', { version: item.version })}
                {` · ${artifactTime(t, item.createdAt, i18n.language)}`}
              </MenuRadioItem>
            ))}
          </MenuRadioGroup>
        </MenuContent>
      </Menu>
      <span role="status" className="flex min-w-0 shrink-0 items-center text-body-sm">
        {shown.version < latest && (
          <TextAction className="text-body-sm" onClick={() => onVersion(latest)}>
            {t('managedSession.artifacts.showVersion', { version: latest })}
          </TextAction>
        )}
      </span>
    </span>
  );
}
