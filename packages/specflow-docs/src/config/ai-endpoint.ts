import { DocsConfigError } from '../errors';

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
