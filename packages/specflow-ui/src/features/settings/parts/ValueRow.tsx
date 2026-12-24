import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { Setting } from '@nevo/specflow-contracts/settings';
import { isHidden } from './hidden';
import { ScopeLabel, type SettingScope } from './ScopeLabel';
import { SettingRow, type SettingRowProps } from './SettingRow';

/** Said of what is in use because neither file sets anything: the product's or a program's default. */
export function DefaultLabel() {
  const { t } = useTranslation();

  return (
    <span className="text-body-sm whitespace-nowrap text-content-muted">
      {t('settings.value.default')}
    </span>
  );
}

export interface ValueRowProps<T> extends Pick<SettingRowProps, 'code' | 'prose'> {
  readonly label: string;
  readonly setting: Setting<T>;
  /** The value in words; the value itself when absent. */
  readonly show?: (value: T) => ReactNode;
  readonly help?: ReactNode;
  /** The value needs a look. */
  readonly attention?: boolean;
  /** What is in use while nothing is set, in words: marked as the default. Absent: "Not set". */
  readonly unset?: ReactNode;
  /** A file sets a value SpecFlow does not use: said in its place. */
  readonly refused?: ReactNode;
  /** What happens while nothing is set; replaces `help`. */
  readonly unsetHelp?: ReactNode;
  /** A setting only this scope can have, whatever set it. */
  readonly scope?: SettingScope;
}

/**
 * One setting of the configuration files. A set value stands as it is; one the host sets names the
 * host and the project's value it wins over; a default is marked as one; a setting with neither says
 * so. A value the Runtime hid says that it is hidden and where to look.
 */
export function ValueRow<T>({
  label,
  setting,
  show = (value) => String(value),
  help,
  attention = false,
  unset,
  refused,
  unsetHelp,
  scope,
  code = false,
  prose,
}: ValueRowProps<T>) {
  const { t } = useTranslation();
  const { value, projectValue, source } = setting;
  const missing = value === undefined;
  const hidden = isHidden(value);
  const hiddenProject = isHidden(projectValue);
  const shownHelp = hidden ? t('settings.value.hiddenHelp') : missing ? (unsetHelp ?? help) : help;
  const shownScope = scope ?? (source === 'local' ? 'host' : undefined);
  const byDefault = source === 'default' || (missing && unset !== undefined);

  return (
    <SettingRow
      label={label}
      value={
        hidden
          ? t('settings.value.hidden')
          : missing
            ? (refused ?? unset ?? t('settings.value.notSet'))
            : show(value)
      }
      muted={hidden || (missing && unset === undefined && refused === undefined)}
      code={code && !missing && !hidden}
      prose={prose}
      attention={attention}
      help={
        projectValue === undefined ? (
          shownHelp
        ) : (
          <>
            {shownHelp ? <div>{shownHelp}</div> : null}
            <div>
              {t('settings.value.inProject')}{' '}
              {hiddenProject ? (
                t('settings.value.hiddenInProject')
              ) : (
                <span className={code ? 'font-mono' : undefined}>{show(projectValue)}</span>
              )}
            </div>
          </>
        )
      }
      origin={
        shownScope || byDefault ? (
          <>
            {shownScope ? <ScopeLabel scope={shownScope} /> : null}
            {byDefault ? <DefaultLabel /> : null}
          </>
        ) : undefined
      }
    />
  );
}
