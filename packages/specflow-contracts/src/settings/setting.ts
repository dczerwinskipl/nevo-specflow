import { Type, type Static, type TSchema } from 'typebox';

import { closedUnion } from '../documents/vocabulary';

/**
 * Where the value in use comes from:
 * - `project`: the committed `.nevo/config.yaml`;
 * - `local`: `.nevo/local/config.yaml` of the computer SpecFlow runs on (its host, never the
 *   computer the browser is open on);
 * - `default`: neither file sets it and the product has a default;
 * - `unset`: nothing is in use: neither file sets it and there is no default, or SpecFlow does not
 *   use what a file sets (a refused folder, the key variable of a replaced endpoint).
 */
export const SETTING_SOURCES = ['project', 'local', 'default', 'unset'] as const;
export const SettingSourceSchema = closedUnion(SETTING_SOURCES);
export type SettingSource = (typeof SETTING_SOURCES)[number];

/** One setting: the value in use, absent exactly when `source` is `unset`. */
export interface Setting<T> {
  readonly value?: T;
  readonly source: SettingSource;
  /** Only with `local`: the committed value it wins over, when the project sets one of this type. */
  readonly projectValue?: T;
  /** Only with `local`: the project sets something that is not a value of this setting. */
  readonly projectRefused?: true;
  /**
   * Only with `project` and `local`: the product default the file's value replaces. Absent when the
   * product has none, or when the Runtime cannot tell it from the settings alone.
   */
  readonly defaultValue?: T;
}

export function settingSchema<T extends TSchema>(value: T) {
  return Type.Object(
    {
      value: Type.Optional(value),
      source: SettingSourceSchema,
      projectValue: Type.Optional(value),
      projectRefused: Type.Optional(Type.Literal(true)),
      defaultValue: Type.Optional(value),
    },
    { additionalProperties: false },
  );
}

/**
 * The part of the configuration files a page shows, as YAML. It is written again from the parsed
 * values, never copied from the file: comments are left out, and every value that is not known to be
 * safe is replaced with {@link HIDDEN_SETTING_VALUE} by the Runtime.
 */
export const SettingsYamlSchema = Type.Object(
  {
    /** Absent: the project file sets nothing for this page. */
    project: Type.Optional(Type.String()),
    /** Absent: the local file does not exist or sets nothing for this page. */
    local: Type.Optional(Type.String()),
  },
  { additionalProperties: false },
);
export type SettingsYaml = Static<typeof SettingsYamlSchema>;

/** Stands for a password hash, a client secret or any value the Runtime does not know to be safe. */
export const HIDDEN_SETTING_VALUE = '<hidden>';
