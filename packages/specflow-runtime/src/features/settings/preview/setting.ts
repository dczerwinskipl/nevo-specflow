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
  /** An older spelling the project file may still use. */
  readonly projectAlias?: string;
  /** A host or a URL. */
  readonly address?: boolean;
}

/**
 * A value in use with the file it comes from. The value is never worked out here: its owner merged
 * the layers, and this only looks which file sets the key. So a value the owner dropped (an API key
 * variable of a replaced endpoint) is `unset`, although the project file has one. `projectValue` is
 * what the file holds, unchecked: `withoutInvalidProjectValues` drops one the contract refuses.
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
  if (declaredAt(documents.local, path) !== undefined) {
    const projectValue = replacedValue(project, input.address === true) as T | undefined;

    return { value, source: 'local', ...(projectValue === undefined ? {} : { projectValue }) };
  }

  return { value, source: project === undefined ? 'default' : 'project' };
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

/** The project's value under a local one; of any shape until the contract drops an invalid one. */
function replacedValue(project: unknown, address: boolean): unknown {
  return address && typeof project === 'string' ? safeAddress(project) : project;
}
