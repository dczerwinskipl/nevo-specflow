import { contentStateOf } from '../../content-state';
import { documentChangeError } from '../errors';
import { assertWritable, finishPlan, newDraft, resolveDocument, type PlanResult } from './draft';
import type { AcceptInitialRequest } from './request';
import type { PlanningSnapshot } from './snapshot';

/**
 * Accept the initial content of a registered document (Specification or Task registry) as it is:
 * registry-only, the entry drops `baselineRevision`, so the document's content state is no longer
 * `baseline` (`../../content-state.ts`); the bytes are never changed. The document is planned as the
 * change's document (with the bytes it has), so every rule that judges a change of that document
 * judges this one too (a Task attempt's read-only `task.md`, `../../write/task-scope.ts`). A
 * document that is not `baseline` is accepted already: the plan changes nothing (no registry), and
 * the request still succeeds. `expectedRevision` is the revision of the content the caller saw.
 */
export function planAcceptInitial(
  snapshot: PlanningSnapshot,
  request: AcceptInitialRequest,
): PlanResult {
  assertWritable(snapshot);
  const document = resolveDocument(snapshot, request.documentId);
  if (document?.kind !== 'registered') {
    throw documentChangeError('document-not-found', 'A registered document is required.');
  }

  const file = document.file;
  if (!file) {
    throw documentChangeError('file-missing', 'The document has no readable file.');
  }

  if (file.revision !== request.expectedRevision) {
    throw documentChangeError(
      'revision-conflict',
      'The document changed since it was read; read it again before accepting its content.',
    );
  }

  const draft = newDraft();
  draft.documents.push({
    id: document.entry.id,
    path: file.path,
    type: document.entry.type,
    sha256: file.sha256,
    bytes: file.bytes,
  });
  if (contentStateOf(document.entry, file.revision) === 'baseline') {
    draft.registry = {
      documents: snapshot.manifest.documents.map((entry) => {
        if (entry.id !== request.documentId) {
          return entry;
        }

        const { baselineRevision: _accepted, ...accepted } = entry;

        return accepted;
      }),
      folders: [...snapshot.manifest.folders],
    };
  }

  return finishPlan(snapshot, 'accept-initial', draft);
}
