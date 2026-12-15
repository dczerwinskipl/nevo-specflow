import { sha256Hex } from '../../../../hash';
import { authoringOf } from '../../../document-authoring';
import { extensionOf, kindForExtension } from '../../content-kinds';
import { documentChangeError } from '../errors';
import { assertWritable, finishPlan, newDraft, resolveDocument, type PlanResult } from './draft';
import type { AuthoringRequest } from './request';
import type { PlanningOptions, PlanningSnapshot } from './snapshot';

/** Registry-only declaration. Bytes, baseline, editor buffer and workflow are never changed. */
export function planAuthoring(
  snapshot: PlanningSnapshot,
  request: AuthoringRequest,
  options: PlanningOptions,
): PlanResult {
  assertWritable(snapshot);
  if (snapshot.container.kind !== 'specification') {
    throw documentChangeError(
      'operation-invalid',
      'Only Specification documents have authoring declarations.',
    );
  }

  const document = resolveDocument(snapshot, request.documentId);
  if (document?.kind !== 'registered') {
    throw documentChangeError('document-not-found', 'A registered document is required.');
  }

  const file = document.file;
  if (!file) {
    throw documentChangeError('file-missing', 'The document has no readable file.');
  }

  if ((file.kind ?? kindForExtension(extensionOf(file.path))) !== 'text') {
    throw documentChangeError('not-editable', 'Only text documents have authoring declarations.');
  }

  if (
    file.revision !== request.expectedRevision ||
    authoringOf(document.entry.authoring).revision !== request.expectedAuthoringRevision
  ) {
    throw documentChangeError(
      'revision-conflict',
      'The saved content or author declaration changed; read it again before choosing.',
    );
  }

  if (request.state !== 'draft' && request.state !== 'ready') {
    throw documentChangeError('operation-invalid', 'Unknown authoring state.');
  }

  const draft = newDraft();
  draft.documents.push({
    id: document.entry.id,
    path: file.path,
    type: document.entry.type,
    sha256: file.sha256,
    bytes: file.bytes,
  });
  if (document.entry.authoring?.state !== request.state) {
    if (!options.operationId) {
      throw documentChangeError('operation-invalid', 'A declaration needs its operation identity.');
    }

    draft.registry = {
      documents: snapshot.manifest.documents.map((entry) =>
        entry.id === request.documentId
          ? {
              ...entry,
              authoring: {
                state: request.state,
                generation: sha256Hex(options.operationId + ':' + entry.id),
              },
            }
          : entry,
      ),
      folders: [...snapshot.manifest.folders],
    };
  }

  return finishPlan(snapshot, 'authoring', draft);
}
