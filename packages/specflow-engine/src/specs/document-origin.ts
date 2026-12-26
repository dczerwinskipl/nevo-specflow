import {
  RecordedDocumentOriginSchema,
  type DocumentOrigin,
  type RecordedDocumentOrigin,
} from '@nevo/specflow-contracts/documents';
import { Value } from 'typebox/value';

/** A registry entry as far as its origin goes. */
interface WithOrigin {
  readonly origin?: RecordedDocumentOrigin;
}

export function isRecordedDocumentOrigin(value: unknown): value is RecordedDocumentOrigin {
  return Value.Check(RecordedDocumentOriginSchema, value);
}

/** The recorded origin of an entry in its stored form (one key order), or nothing to spread. */
export function originEntry(entry: WithOrigin): WithOrigin {
  if (entry.origin === undefined) {
    return {};
  }

  const { ref, sessionId, revision, broughtBy } = entry.origin;

  return {
    origin: { ref, sessionId, revision, ...(broughtBy !== undefined ? { broughtBy } : {}) },
  };
}

/** The entry as a document of its own: a person renamed or moved the file, so it is theirs now. */
export function withoutBroughtBy<T extends WithOrigin>(entry: T): T {
  if (entry.origin?.broughtBy === undefined) {
    return entry;
  }

  const { broughtBy: _broughtBy, ...origin } = entry.origin;

  return { ...entry, origin };
}

/** Whether the entry is a file another document brought along: a part of it, no document to read. */
export function isBroughtFile(entry: WithOrigin): boolean {
  return entry.origin?.broughtBy !== undefined;
}

/**
 * Where the document's content came from, while its file still has exactly the revision that was
 * handed over (as `contentStateOf` does for the baseline); a changed file has no origin.
 * A file above the content hash limit has no comparable revision, so its origin is not reported.
 */
export function originOf(
  entry: WithOrigin,
  revision: string,
): { readonly origin?: DocumentOrigin } {
  return entry.origin?.revision === revision
    ? { origin: { ref: entry.origin.ref, sessionId: entry.origin.sessionId } }
    : {};
}
