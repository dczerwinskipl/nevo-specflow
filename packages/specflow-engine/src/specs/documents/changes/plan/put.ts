import type { ManifestDocument } from '../../../model';
import { foldPathKey } from '../../../document-rules/document-paths';
import { classifyContent, extensionOf } from '../../content-kinds';
import { TEXT_CONTENT_MAX_BYTES } from '../../limits';
import { documentChangeError } from '../errors';
import {
  CREATE_DOCUMENTS_MAX_FILES,
  PUT_DOCUMENTS_MAX_TOTAL_BYTES,
  PUT_FILE_MAX_BYTES,
} from '../limits';
import { isRequiredDocument } from './container';
import { assertCreatablePath, assertFree, newRegistryEntry, type Claimed } from './create';
import {
  assertWritable,
  finishPlan,
  newDraft,
  occupancyAfter,
  stateOfContent,
  stateOfFile,
  type PlanResult,
} from './draft';
import type { PutEntry, PutRequest } from './request';
import type { PlanningOptions, PlanningSnapshot } from './snapshot';

/**
 * Plan of a put: each document has the given content afterwards, whatever its path held before. A
 * free path is created and registered (its type is required); a registered document keeps its id,
 * type and authoring state and gets the new bytes. Both record the origin of the content. A file
 * nobody registered is never replaced, and neither is the required document of the container, which
 * has rules of its own. The same content with the same origin changes nothing.
 *
 * Internal to the Engine: no transport takes this action from a client.
 */
export function planPut(
  snapshot: PlanningSnapshot,
  request: PutRequest,
  options: PlanningOptions = {},
): PlanResult {
  assertWritable(snapshot);
  assertRequestBounds(request);
  const registry: ManifestDocument[] = [...snapshot.manifest.documents];
  const occupancy = occupancyAfter(snapshot, () => false);
  const claimed: Claimed = { files: new Set(), folders: new Set() };
  const draft = newDraft();
  for (const entry of request.documents) {
    const post = stateOfContent(entry.content);
    const origin = { ...entry.origin, revision: post.sha256 };
    const file = snapshot.files.find((candidate) => candidate.path === entry.path);
    const position = registry.findIndex((candidate) => candidate.path === entry.path);
    let document: ManifestDocument;
    if (position === -1) {
      if (file !== undefined) {
        throw documentChangeError(
          'path-conflict',
          `"${entry.path}" exists and is not registered. Classify it first, or use another path.`,
        );
      }

      assertNewDocument(snapshot, entry);
      assertCreatablePath(snapshot, entry.path);
      assertFree(occupancy, claimed, entry.path, 'file');
      document = { ...newRegistryEntry(snapshot, registry, entry, options), origin };
      registry.push(document);
      draft.allocatedIds.push(document.id);
    } else {
      document = { ...replaceable(snapshot, registry[position]!, entry), origin };
      registry[position] = document;
    }

    if (file?.sha256 !== post.sha256) {
      draft.writes.push({
        path: entry.path,
        pre: file === undefined ? null : stateOfFile(file),
        post,
        content: entry.content,
      });
    }

    draft.documents.push({ id: document.id, path: entry.path, type: document.type, ...post });
  }

  draft.registry = { documents: registry, folders: [...snapshot.manifest.folders] };

  return finishPlan(snapshot, 'put', draft);
}

function assertRequestBounds({ documents }: PutRequest): void {
  if (documents.length < 1 || documents.length > CREATE_DOCUMENTS_MAX_FILES) {
    throw documentChangeError(
      'limit-exceeded',
      `One change holds 1 to ${String(CREATE_DOCUMENTS_MAX_FILES)} documents.`,
    );
  }

  if (new Set(documents.map((entry) => foldPathKey(entry.path))).size !== documents.length) {
    throw documentChangeError('operation-invalid', 'A document path appears twice.');
  }

  let total = 0;
  for (const { path, content } of documents) {
    const text = classifyContent(extensionOf(path), content).kind === 'text';
    if (content.byteLength > (text ? TEXT_CONTENT_MAX_BYTES : PUT_FILE_MAX_BYTES)) {
      throw documentChangeError('too-large', `"${path}" exceeds the content limit.`);
    }

    total += content.byteLength;
  }

  if (total > PUT_DOCUMENTS_MAX_TOTAL_BYTES) {
    throw documentChangeError('too-large', 'The documents exceed the total content limit.');
  }
}

function assertNewDocument(
  snapshot: PlanningSnapshot,
  entry: PutEntry,
): asserts entry is PutEntry & { readonly type: string } {
  if (snapshot.container.kind === 'task' && entry.path.includes('/')) {
    throw documentChangeError(
      'path-invalid',
      `A Task has no folders. Use a file name: "${entry.path.split('/').at(-1)!}".`,
    );
  }

  if (entry.type === undefined) {
    throw documentChangeError(
      'type-invalid',
      `"${entry.path}" is a new document and needs a type: "…=${entry.path}:<type>". \`workflow context\` lists the types.`,
    );
  }
}

/** The registered document an entry replaces, when it may. */
function replaceable(
  snapshot: PlanningSnapshot,
  document: ManifestDocument,
  entry: PutEntry,
): ManifestDocument {
  if (isRequiredDocument(snapshot.container, document)) {
    throw documentChangeError(
      'protected',
      `"${entry.path}" is the required document and is not replaced this way.`,
    );
  }

  if (entry.type !== undefined && entry.type !== document.type) {
    throw documentChangeError(
      'type-invalid',
      `"${entry.path}" is a document of type "${document.type}". Leave the type out to replace it.`,
    );
  }

  return document;
}
