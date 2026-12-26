import { TASK_DOCUMENTS_MAX } from '@nevo/specflow-contracts/documents';

import type { ManifestDocument } from '../../../model';
import { foldPathKey } from '../../../document-rules/document-paths';
import { classifyContent, extensionOf } from '../../content-kinds';
import { TEXT_CONTENT_MAX_BYTES } from '../../limits';
import { documentChangeError } from '../errors';
import {
  CREATE_DOCUMENTS_MAX_FILES,
  PUT_BROUGHT_MAX_FILES,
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
 * The files a document brings along are registered with its type and name it in their origin. Those
 * it brought before and neither brings nor uses now are removed, unless somebody changed, renamed or
 * moved them since.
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

  /** `broughtBy`: the document the file comes with; a document itself has none. */
  function put(entry: PutEntry, broughtBy?: ManifestDocument): ManifestDocument {
    const post = stateOfContent(entry.content);
    const { ref, sessionId } = entry.origin;
    const origin = {
      ref,
      sessionId,
      revision: post.sha256,
      ...(broughtBy ? { broughtBy: broughtBy.id } : {}),
    };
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
      const present = registry[position]!;
      const owner = present.origin?.broughtBy;
      // The document that brought it may be deleted by now; then the next one may have the file.
      const left = owner !== undefined && registry.every(({ id }) => id !== owner);
      if (owner !== broughtBy?.id && !left) {
        throw documentChangeError(
          'path-conflict',
          `"${entry.path}" belongs to ${broughtBy ? 'something else' : 'another document, which brought it'}. Use another path for the document.`,
        );
      }

      document = {
        // A file follows the type of its document, which may have another one by now.
        ...(broughtBy
          ? { ...present, type: broughtBy.type }
          : replaceable(snapshot, present, entry)),
        origin,
      };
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

    return document;
  }

  for (const { files, uses = [], ...entry } of request.documents) {
    const document = put(entry);
    if (files === undefined) {
      continue;
    }

    const { type } = document;
    const named = new Set([...files.map((file) => file.path), ...uses]);
    for (const file of files) {
      put({ ...file, type }, document);
    }

    for (const earlier of broughtFiles(snapshot, entry.path)) {
      const file = snapshot.files.find((candidate) => candidate.path === earlier.path);
      if (named.has(earlier.path) || (file && file.sha256 !== earlier.origin?.revision)) {
        continue;
      }

      registry.splice(
        registry.findIndex((candidate) => candidate.id === earlier.id),
        1,
      );
      draft.removedDocumentIds.push(earlier.id);
      if (file) {
        draft.removals.push({ path: file.path, pre: stateOfFile(file) });
      }
    }
  }

  if (snapshot.container.kind === 'task' && registry.length > TASK_DOCUMENTS_MAX) {
    throw documentChangeError(
      'limit-exceeded',
      `A Task holds at most ${String(TASK_DOCUMENTS_MAX)} files, the pictures of its pages included, and this would make ${String(registry.length)}. Use fewer pictures.`,
    );
  }

  draft.registry = { documents: registry, folders: [...snapshot.manifest.folders] };

  return finishPlan(snapshot, 'put', draft);
}

/** The registered files the document at `path` brought along. */
export function broughtFiles(
  { manifest: { documents } }: PlanningSnapshot,
  path: string,
): readonly ManifestDocument[] {
  const owner = documents.find((document) => document.path === path);

  return owner ? documents.filter(({ origin }) => origin?.broughtBy === owner.id) : [];
}

/** Rounded up, so a size over a limit never reads as the limit. */
const mib = (bytes: number) => String(Math.ceil((bytes / 1024 / 1024) * 10) / 10);

function assertRequestBounds({ documents }: PutRequest): void {
  if (documents.length < 1 || documents.length > CREATE_DOCUMENTS_MAX_FILES) {
    throw documentChangeError(
      'limit-exceeded',
      `One change holds 1 to ${String(CREATE_DOCUMENTS_MAX_FILES)} documents.`,
    );
  }

  const files = documents.flatMap((entry) => entry.files ?? []);
  if (files.length > PUT_BROUGHT_MAX_FILES) {
    throw documentChangeError(
      'limit-exceeded',
      `The documents of one change bring at most ${String(PUT_BROUGHT_MAX_FILES)} files along.`,
    );
  }

  const written = [...documents, ...files];
  if (new Set(written.map((entry) => foldPathKey(entry.path))).size !== written.length) {
    throw documentChangeError('operation-invalid', 'A document path appears twice.');
  }

  let total = 0;
  for (const { path, content } of written) {
    const text = classifyContent(extensionOf(path), content).kind === 'text';
    if (content.byteLength > (text ? TEXT_CONTENT_MAX_BYTES : PUT_FILE_MAX_BYTES)) {
      throw documentChangeError('too-large', `"${path}" exceeds the content limit.`);
    }

    total += content.byteLength;
  }

  if (total > PUT_DOCUMENTS_MAX_TOTAL_BYTES) {
    throw documentChangeError(
      'too-large',
      `The documents and the pictures they bring have ${mib(total)} MiB together, and one change takes at most ${mib(PUT_DOCUMENTS_MAX_TOTAL_BYTES)} MiB. Use fewer pictures or smaller ones, such as photographs of a smaller width, or hand over fewer documents at once.`,
    );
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
