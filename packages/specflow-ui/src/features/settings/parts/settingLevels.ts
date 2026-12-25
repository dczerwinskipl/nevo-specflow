import type { Setting } from '@nevo/specflow-contracts/settings';

/**
 * Where a value can come from, the strongest first: the local file on the computer SpecFlow runs on,
 * the project's file in the repository, or the default when no file sets one.
 */
export type SettingLevelName = 'local' | 'project' | 'default';

export interface SettingLevel<T> {
  readonly name: SettingLevelName;
  /** `overridden`: a stronger level replaces its value; `none`: it has no value. */
  readonly state: 'used' | 'overridden' | 'none';
  readonly value?: T;
}

/**
 * All three levels of a setting with the value of each. None is in use while the setting is `unset`.
 */
export function settingLevels<T>({
  value,
  source,
  projectValue,
  defaultValue,
}: Setting<T>): readonly SettingLevel<T>[] {
  const level = (name: SettingLevelName, replaced?: T): SettingLevel<T> =>
    source === name && value !== undefined
      ? { name, state: 'used', value }
      : replaced === undefined
        ? { name, state: 'none' }
        : { name, state: 'overridden', value: replaced };

  return [level('local'), level('project', projectValue), level('default', defaultValue)];
}
