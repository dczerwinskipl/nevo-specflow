import { DocsConfigError } from '../errors';
import type { ConfigRecord } from './values';

/** Keys that would hold a secret value; named explicitly so the error says what to do instead. */
export const SECRET_KEY =
  /^(?:api[-_]?key|key|token|access[-_]?token|secret|password|authorization|bearer)$/i;

/** Upper-case environment variable names; a literal key (mixed case, `-`, `.`) never matches. */
export const ENV_VAR_NAME = /^[A-Z_][A-Z0-9_]*$/;

export function nonEmptyString(value: unknown, path: string): string {
  if (typeof value !== 'string' || value.trim() === '' || value !== value.trim()) {
    throw new DocsConfigError(`${path} must be a non-empty string without surrounding spaces.`);
  }

  return value;
}

export function baseUrl(value: unknown, path: string): string {
  const text = nonEmptyString(value, path);
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    throw new DocsConfigError(`${path} must be an absolute http or https URL (got '${text}').`);
  }

  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new DocsConfigError(`${path} must be an absolute http or https URL (got '${text}').`);
  }

  if (url.username !== '' || url.password !== '' || url.search !== '' || url.hash !== '') {
    throw new DocsConfigError(
      `${path} must not contain credentials, a query or a fragment; name the API key's environment variable in ${path.slice(0, path.lastIndexOf('.'))}.apiKeyEnv.`,
    );
  }

  return text;
}

/**
 * Normalizes an endpoint base URL the same way the OpenAI-compatible adapter does: lower-case
 * scheme and host, default port dropped (`URL.origin`), trailing slashes stripped.
 */
export function normalizeEndpointBaseUrl(value: string): string {
  const url = new URL(value);
  const path = url.pathname.replace(/\/+$/u, '');

  return `${url.origin}${path}${url.search}`;
}

/**
 * Merges ordered AI endpoint layers (lowest to highest precedence). Whenever a higher layer
 * changes `baseUrl` (under `normalizeEndpointBaseUrl`), any inherited `apiKeyEnv` from lower
 * layers is dropped so credentials are never forwarded to a different endpoint unless the higher
 * layer explicitly declares its own `apiKeyEnv`.
 */
export function mergeAiEndpointLayers(
  layers: readonly (ConfigRecord | undefined)[],
): ConfigRecord | undefined {
  let merged: Record<string, unknown> | undefined;
  for (const layer of layers) {
    if (layer === undefined) {
      continue;
    }

    if (merged === undefined) {
      merged = { ...layer };
      continue;
    }

    const previousBaseUrl = typeof merged.baseUrl === 'string' ? merged.baseUrl : undefined;
    const nextBaseUrl = typeof layer.baseUrl === 'string' ? layer.baseUrl : undefined;
    if (
      previousBaseUrl !== undefined &&
      nextBaseUrl !== undefined &&
      normalizeEndpointBaseUrl(previousBaseUrl) !== normalizeEndpointBaseUrl(nextBaseUrl)
    ) {
      delete merged.apiKeyEnv;
    }

    merged = { ...merged, ...layer };
  }

  return merged;
}
