import { HIDDEN_SETTING_VALUE, type SettingsYaml } from '@nevo/specflow-contracts/settings';
import { stringify } from 'yaml';

import type { ConfigurationDocuments } from '../../../config/types';
import { isRecord } from '../../../config/parsing/value-parsers';
import { safeAddress } from './redact';

/**
 * What a page may show of the configuration files. A key that is not listed is shown with its name and
 * its value hidden, so a secret, and a key added to the configuration later, is hidden until it is
 * listed here.
 *
 * - `text`: a scalar or a list of scalars that is safe to show;
 * - `address`: the same for a host or a URL ({@link safeAddress});
 * - `secret`: known, its value always hidden;
 * - `elsewhere`: known, but a setting of another page; left out;
 * - an object: a mapping by key, `*` for any other key;
 * - a one-element list: a list of such entries.
 */
export type PreviewShape =
  | 'text'
  | 'address'
  | 'secret'
  | 'elsewhere'
  | { readonly [key: string]: PreviewShape }
  | readonly [PreviewShape];

/** The entries of one mapping, by key. */
export type PreviewShapes = Readonly<Record<string, PreviewShape>>;

const LEFT_OUT = Symbol('left out');

/** The top-level keys of `shape` in each file, as YAML written again from the parsed values. */
export function yamlPreview(documents: ConfigurationDocuments, shape: PreviewShapes): SettingsYaml {
  const project = previewOf(documents.project, shape);
  const local = previewOf(documents.local, shape);

  return {
    ...(project === undefined ? {} : { project }),
    ...(local === undefined ? {} : { local }),
  };
}

export function previewOf(document: unknown, shape: PreviewShapes): string | undefined {
  if (!isRecord(document)) {
    return undefined;
  }

  // Other top-level keys belong to other pages or to no page at all.
  const own = Object.fromEntries(
    Object.entries(document).filter(
      ([key, value]) => value !== undefined && Object.hasOwn(shape, key),
    ),
  );
  const shown = project(own, shape);

  return shown === LEFT_OUT ? undefined : toYaml(shown);
}

export function toYaml(value: unknown): string {
  return stringify(value, { lineWidth: 0, aliasDuplicateObjects: false });
}

function project(value: unknown, shape: PreviewShape | undefined): unknown {
  if (shape === 'elsewhere') {
    return LEFT_OUT;
  }

  if (shape === 'text' || shape === 'address') {
    const scalar = (entry: unknown) => safeScalar(entry, shape);

    return Array.isArray(value) ? value.map(scalar) : scalar(value);
  }

  if (isListShape(shape)) {
    return Array.isArray(value)
      ? value.map((entry) => project(entry, shape[0])).filter((entry) => entry !== LEFT_OUT)
      : HIDDEN_SETTING_VALUE;
  }

  if (shape === undefined || shape === 'secret' || !isRecord(value)) {
    return HIDDEN_SETTING_VALUE;
  }

  let unlisted = 0;
  const entries = Object.entries(value).flatMap(([key, entry]) => {
    const entryShape = Object.hasOwn(shape, key) ? shape[key] : shape['*'];
    if (entryShape === undefined) {
      unlisted += 1;

      return [[hiddenKey(unlisted), HIDDEN_SETTING_VALUE] as const];
    }

    const shown = project(entry, entryShape);

    return shown === LEFT_OUT ? [] : [[key, shown] as const];
  });

  return entries.length === 0 ? LEFT_OUT : Object.fromEntries(entries);
}

/** A mistyped key can hold a secret itself; the number keeps several of one mapping apart. */
function hiddenKey(position: number): string {
  return position === 1 ? HIDDEN_SETTING_VALUE : `${HIDDEN_SETTING_VALUE} ${String(position)}`;
}

/** `Array.isArray` does not narrow a readonly tuple. */
function isListShape(shape: PreviewShape | undefined): shape is readonly [PreviewShape] {
  return Array.isArray(shape);
}

function safeScalar(value: unknown, kind: 'text' | 'address'): unknown {
  if (typeof value === 'string') {
    return kind === 'address' ? safeAddress(value) : value;
  }

  return typeof value === 'number' || typeof value === 'boolean' || value === null
    ? value
    : HIDDEN_SETTING_VALUE;
}
