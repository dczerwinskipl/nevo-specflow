import { CATALOGUE_ID_PATTERN } from '@nevo/specflow-contracts/documents';
import { sha256Hex } from '../../../../hash';
import { documentChangeError } from '../errors';
import { requiredDocumentType } from './container';
import { assertWritable, finishPlan, newDraft, resolveDocument, type PlanResult } from './draft';
import type { RetypeRequest } from './request';
import type { PlanningOptions, PlanningSnapshot } from './snapshot';

const CATALOGUE_ID = new RegExp(CATALOGUE_ID_PATTERN, 'u');
const PROTECTED_TYPES = new Set(['overview', 'task']);

/**
 * Registry-only type change for an already registered Specification or Task document.
 * Preserves id, path, content bytes, baselineRevision, authoring declaration, and references.
 */
export function planRetype(
  snapshot: PlanningSnapshot,
  request: RetypeRequest,
  options: PlanningOptions = {},
): PlanResult {
  assertWritable(snapshot);

  const document = resolveDocument(snapshot, request.documentId);
  if (document?.kind !== 'registered') {
    throw documentChangeError('document-not-found', 'A registered document is required.');
  }

  const protectedType = requiredDocumentType(snapshot.container);
  if (document.entry.id === protectedType || document.entry.type === protectedType) {
    throw documentChangeError('protected', 'The protected document cannot change type.');
  }

  const file = document.file;
  if (!file) {
    throw documentChangeError('file-missing', 'The document has no readable file.');
  }

  if (sha256Hex(snapshot.manifestText) !== request.expectedRegistryRevision) {
    throw documentChangeError(
      'revision-conflict',
      'The document registry changed; read it again before changing the type.',
    );
  }

  if (
    request.catalogueRevision !== undefined &&
    options.currentCatalogueRevision !== undefined &&
    options.currentCatalogueRevision !== request.catalogueRevision
  ) {
    throw documentChangeError('catalogue-stale', 'The catalogue changed since it was read.');
  }

  if (!CATALOGUE_ID.test(request.type)) {
    throw documentChangeError('type-invalid', 'The document type id is not valid.');
  }

  if (PROTECTED_TYPES.has(request.type)) {
    throw documentChangeError('operation-invalid', 'System document types cannot be assigned.');
  }

  const sameType = document.entry.type === request.type;
  if (
    !sameType &&
    options.validDocumentTypes !== undefined &&
    !options.validDocumentTypes.has(request.type)
  ) {
    throw documentChangeError('type-invalid', 'The document type is not in the active catalogue.');
  }

  const draft = newDraft();
  draft.documents.push({
    id: document.entry.id,
    path: file.path,
    type: request.type,
    sha256: file.sha256,
    bytes: file.bytes,
  });

  if (!sameType) {
    draft.registry = {
      documents: snapshot.manifest.documents.map((entry) =>
        entry.id === request.documentId ? { ...entry, type: request.type } : entry,
      ),
      folders: [...snapshot.manifest.folders],
    };
  }

  return finishPlan(snapshot, 'retype', draft);
}
