import { HIDDEN_SETTING_VALUE } from '@nevo/specflow-contracts/settings';

/** The user part of a URL inside any text: `https://user:password@host` keeps only the host. */
const URL_CREDENTIALS = /([a-z][a-z0-9+.-]{0,20}:\/\/)[^\s/?#]+@/giu;

export function hideUrlCredentials(text: string): string {
  return text.replace(URL_CREDENTIALS, `$1${HIDDEN_SETTING_VALUE}@`);
}

/** A URL at the end of a shortened text, where the `@` after its credentials can be cut off. */
const CUT_URL = /([a-z][a-z0-9+.-]{0,20}:\/\/)[^\s/?#]*\.\.\.$/iu;

/** {@link hideUrlCredentials} for a text that was shortened, with `...`, before it came here. */
export function hideShortenedUrlCredentials(text: string): string {
  return hideUrlCredentials(text).replace(CUT_URL, `$1${HIDDEN_SETTING_VALUE}...`);
}

/**
 * A host or a URL of the configuration. SpecFlow refuses one with credentials, a query or a fragment,
 * but not in a project value the host replaces, so here it is hidden whole instead of trusted.
 */
export function safeAddress(value: string): string {
  return /[@?#]/u.test(value) ? HIDDEN_SETTING_VALUE : value;
}

/** Every string of an answer without URL credentials: the last pass, whatever a page let through. */
export function withoutUrlCredentials<T>(value: T): T {
  return redact(value) as T;
}

function redact(value: unknown): unknown {
  if (typeof value === 'string') {
    return hideUrlCredentials(value);
  }

  if (Array.isArray(value)) {
    return value.map(redact);
  }

  if (typeof value === 'object' && value !== null) {
    return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, redact(entry)]));
  }

  return value;
}
