import {
  RecordedDocumentOriginSchema,
  type DocumentOrigin,
  type RecordedDocumentOrigin,
} from '@nevo/specflow-contracts/documents';
import { Value } from 'typebox/value';

import type { ManifestDocument } from './model';

export function isRecordedDocumentOrigin(value: unknown): value is RecordedDocumentOrigin {
  return Value.Check(RecordedDocumentOriginSchema, value);
}

/** The recorded origin of an entry in its stored form (one key order), or nothing to spread. */
export function originEntry(entry: Pick<ManifestDocument, 'origin'>): {
  readonly origin?: RecordedDocumentOrigin;
} {
  if (entry.origin === undefined) {
    return {};
  }

  const { ref, sessionId, revision } = entry.origin;

  return { origin: { ref, sessionId, revision } };
}

/**
 * Where the document's content came from, while its file still has exactly the revision that was
 * handed over (as `contentStateOf` does for the baseline); a changed file has no origin.
 * A file above the content hash limit has no comparable revision, so its origin is not reported.
 */
export function originOf(
  entry: Pick<ManifestDocument, 'origin'>,
  revision: string,
): { readonly origin?: DocumentOrigin } {
  return entry.origin?.revision === revision
    ? { origin: { ref: entry.origin.ref, sessionId: entry.origin.sessionId } }
    : {};
}
