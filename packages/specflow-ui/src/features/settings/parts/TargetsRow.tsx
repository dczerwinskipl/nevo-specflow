import { useTranslation } from 'react-i18next';
import type { SettingsPlace } from '../pages/settingsPages';
import { SettingRow } from './SettingRow';
import { TargetLink, TargetLinks } from './TargetLink';

interface Target {
  readonly place: SettingsPlace;
  readonly title: string;
  readonly note?: string;
}

/** Several definitions under one name, each a link; one with a note has a line of its own. */
export function TargetsRow({ label, targets }: { label: string; targets: readonly Target[] }) {
  const { t } = useTranslation();
  const none = targets.length === 0;

  return (
    <SettingRow
      label={label}
      muted={none}
      value={
        none ? (
          t('settings.value.none')
        ) : targets.every(({ note }) => note === undefined) ? (
          <TargetLinks places={targets} />
        ) : (
          <ul className="m-0 grid list-none gap-3 p-0">
            {targets.map(({ place, title, note }) => (
              <li key={`${place.page}/${place.item ?? ''}`} className="grid gap-0.5">
                <span>
                  <TargetLink place={place}>{title}</TargetLink>
                </span>
                {note ? <span className="text-body-sm text-content-secondary">{note}</span> : null}
              </li>
            ))}
          </ul>
        )
      }
    />
  );
}
