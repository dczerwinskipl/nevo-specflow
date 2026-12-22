import type { TSchema } from 'typebox';

/**
 * Derive a read-tolerant TypeBox schema from a strict persisted-file schema by removing
 * `additionalProperties: false` recursively. Required fields, known property types, patterns,
 * bounds, and domain invariants stay enforced, while unknown or retired keys on disk are tolerated.
 */
export function openPersistedSchema<T extends TSchema>(schema: T): T {
  return transform(schema) as T;
}

function transform(node: unknown): unknown {
  if (Array.isArray(node)) {
    return node.map(transform);
  }

  if (!node || typeof node !== 'object') {
    return node;
  }

  const record = node as Record<string, unknown>;
  const next: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(record)) {
    if (key === 'additionalProperties' && value === false) {
      continue;
    }

    if (key === 'properties' && value && typeof value === 'object' && !Array.isArray(value)) {
      const properties: Record<string, unknown> = {};
      for (const [propKey, propSchema] of Object.entries(value as Record<string, unknown>)) {
        properties[propKey] = transform(propSchema);
      }

      next.properties = properties;
      continue;
    }

    if (key === 'items' || key === 'anyOf' || key === 'oneOf' || key === 'allOf') {
      next[key] = transform(value);
      continue;
    }

    next[key] = value;
  }

  return next;
}
