import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { Setting } from '@nevo/specflow-contracts/settings';
import { isHidden } from './hidden';
import { SettingOrigin, type SettingOriginProps } from './SettingOrigin';
import { SettingRow, type SettingRowProps } from './SettingRow';
import { settingLevels } from './settingLevels';

export interface ValueRowProps<T>
  extends Pick<SettingRowProps, 'code' | 'problem' | 'prose'>, Pick<SettingOriginProps, 'notes'> {
  readonly label: string;
  readonly setting: Setting<T>;
  /** The value in words; the value itself when absent. */
  readonly show?: (value: T) => ReactNode;
  /** The value in use as a link to what it names; the values of the levels stay text. */
  readonly link?: (value: T) => ReactNode;
  readonly help?: ReactNode;
  /** The default in words, when the settings have no value for it. */
  readonly byDefault?: ReactNode;
  /** Said in place of "Not set" when nothing is in use. */
  readonly notSet?: ReactNode;
  /** What happens while no file sets a value; replaces `help`. */
  readonly unsetHelp?: ReactNode;
  /** The project's file that holds the value, when it is not its configuration file. */
  readonly file?: string;
}

/**
 * One setting with the value in use and where it comes from, which opens the values of every level.
 * A setting with neither a value nor a default says so and has no origin. A value the Runtime hid
 * says that it is hidden and where to look.
 */
export function ValueRow<T>({
  label,
  setting,
  show = (value) => String(value),
  link = show,
  help,
  problem,
  byDefault,
  notSet,
  unsetHelp,
  file,
  notes,
  code = false,
  prose,
}: ValueRowProps<T>) {
  const { t } = useTranslation();
  const { value, source } = setting;
  const missing = value === undefined;
  const hidden = isHidden(value);
  const inWords = (of: T) =>
    isHidden(of) ? (
      t('settings.value.hidden')
    ) : code ? (
      <span className="font-mono text-body-sm">{show(of)}</span>
    ) : (
      show(of)
    );
  const levels = settingLevels(setting).map(({ name, state, value: of }) =>
    of !== undefined
      ? { name, state, value: inWords(of) }
      : name === 'default' && byDefault !== undefined
        ? {
            name,
            state: source === 'unset' ? ('used' as const) : ('overridden' as const),
            value: byDefault,
          }
        : { name, state },
  );

  return (
    <SettingRow
      label={label}
      value={
        hidden
          ? t('settings.value.hidden')
          : missing
            ? (byDefault ?? notSet ?? t('settings.value.notSet'))
            : link(value)
      }
      muted={hidden || (missing && byDefault === undefined && notSet === undefined)}
      code={code && !missing && !hidden}
      prose={prose}
      problem={problem}
      help={hidden ? t('settings.value.hiddenHelp') : missing ? (unsetHelp ?? help) : help}
      origin={
        missing && byDefault === undefined ? undefined : (
          <SettingOrigin label={label} levels={levels} file={file} notes={notes} />
        )
      }
    />
  );
}
