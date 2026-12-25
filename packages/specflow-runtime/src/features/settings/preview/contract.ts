import { Type, type TSchema } from 'typebox';
import { Value } from 'typebox/value';

import { isRecord } from '../../../config/parsing/value-parsers';

const REPLACED_VALUES: readonly string[] = ['projectValue', 'defaultValue'];

/**
 * An answer without the replaced values its contract refuses. A project value the host replaces is
 * validated by nobody, so it can be anything, and one that breaks a union fails the whole response.
 */
export function withoutInvalidReplacedValues<T>(schema: TSchema, answer: T): T {
  return prune(schema, answer) as T;
}

function prune(schema: TSchema, value: unknown): unknown {
  if (Type.IsArray(schema) && Array.isArray(value)) {
    return value.map((entry) => prune(schema.items, entry));
  }

  if (!isRecord(value)) {
    return value;
  }

  if (Type.IsUnion(schema)) {
    const branch = schema.anyOf.find(
      (entry) =>
        Type.IsObject(entry) &&
        entry.properties.status !== undefined &&
        Value.Check(entry.properties.status, value.status),
    );

    return branch === undefined ? value : prune(branch, value);
  }

  if (!Type.IsObject(schema)) {
    return value;
  }

  return Object.fromEntries(
    Object.entries(value).flatMap(([key, entry]) => {
      const property = schema.properties[key];
      if (property === undefined) {
        return [[key, entry]];
      }

      return REPLACED_VALUES.includes(key) && !Value.Check(property, entry)
        ? []
        : [[key, prune(property, entry)]];
    }),
  );
}
