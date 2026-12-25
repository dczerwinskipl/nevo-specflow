import type { Setting } from '@nevo/specflow-contracts/settings';

import type { ConfigurationDocuments } from '../../../config/types';
import { isRecord } from '../../../config/parsing/value-parsers';
import { safeAddress } from './redact';

export interface SettingInput<T> {
  readonly documents: ConfigurationDocuments;
  /** Where the files set it, for example `runtime.server.port`. */
  readonly path: string;
  /** The value in use, as the owner of the setting resolved it (its default included). */
  readonly value: T | undefined;
  /** What its owner uses when no file sets it, from the owner's own code; absent when there is none. */
  readonly defaultValue?: T | undefined;
  /** An older spelling the project file may still use. */
  readonly projectAlias?: string;
  /** A host or a URL. */
  readonly address?: boolean;
}

/**
 * A value in use with the file it comes from. The value is never worked out here: its owner merged
 * the layers, and this only looks which file sets the key. So a value the owner dropped (an API key
 * variable of a replaced endpoint) is `unset`, although the project file has one. `projectValue` is
 * what the file holds, unchecked: `withoutInvalidReplacedValues` turns one the contract refuses into `projectRefused`.
 */
export function settingOf<T>(input: SettingInput<T>): Setting<T> {
  const { documents, path, value } = input;
  if (value === undefined) {
    return { source: 'unset' };
  }

  const project =
    declaredAt(documents.project, path) ??
    (input.projectAlias === undefined
      ? undefined
      : declaredAt(documents.project, input.projectAlias));
  const local = declaredAt(documents.local, path) !== undefined;
  if (!local && project === undefined) {
    return { value, source: 'default' };
  }

  const shown = (replaced: unknown) => replacedValue(replaced, input.address === true) as T;

  return {
    value,
    source: local ? 'local' : 'project',
    ...(local && project !== undefined ? { projectValue: shown(project) } : {}),
    ...(input.defaultValue === undefined ? {} : { defaultValue: shown(input.defaultValue) }),
  };
}

/** The value a file sets at a dotted path; `undefined` when it sets none. */
function declaredAt(document: unknown, path: string): unknown {
  let current: unknown = document;
  for (const key of path.split('.')) {
    if (!isRecord(current) || !Object.hasOwn(current, key)) {
      return undefined;
    }

    current = current[key];
  }

  return current;
}

/** A value another one replaces; of any shape until the contract drops an invalid one. */
function replacedValue(replaced: unknown, address: boolean): unknown {
  return address && typeof replaced === 'string' ? safeAddress(replaced) : replaced;
}
