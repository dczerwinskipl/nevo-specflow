import type { DocumentOperationInput, DocumentOrigin } from '@nevo/specflow-contracts/documents';

import { documentChangeError } from '../errors';

/** A client request of a document change, normalised: one shape per action. Contents are strings. */
export interface SaveRequest {
  readonly action: 'save';
  readonly documentId: string;
  readonly content: string;
  readonly expectedRevision: string;
}

export interface SaveAllEntry {
  readonly documentId: string;
  readonly content: string;
  readonly expectedRevision: string;
}

export interface SaveAllRequest {
  readonly action: 'save-all';
  readonly documents: readonly SaveAllEntry[];
}

export interface CreateEntry {
  /** Relative to the Specification directory. */
  readonly path: string;
  /** Absent: the file is created unclassified. */
  readonly type?: string;
  /** The text. For a template it is the rendered template. */
  readonly content: string;
  /** Present when `content` is the rendering of this template. */
  readonly templateId?: string;
}

export interface CreateRequest {
  readonly action: 'create';
  readonly documents: readonly CreateEntry[];
  readonly folders: readonly string[];
  /** The catalogue revision the client rendered against; required when any entry has a template. */
  readonly catalogueRevision?: string;
}

/**
 * A create entry that names a template of the Specification's archetype instead of carrying text.
 * Admission renders it from the project catalogue and turns it into a {@link CreateEntry}; the planner
 * never sees this shape.
 */
export interface TemplateCreateEntry {
  /** Relative to the Specification directory; absent: the template's own filename. */
  readonly path?: string;
  /** Absent: the template's document type. A different one is refused. */
  readonly type?: string;
  readonly templateId: string;
  /** Never set: a template entry has no text of its own. */
  readonly content?: undefined;
}

/** A create as a client states it: entries with text, and entries that name a template. */
export interface UnresolvedCreateRequest {
  readonly action: 'create';
  readonly documents: readonly (CreateEntry | TemplateCreateEntry)[];
  readonly folders: readonly string[];
  readonly catalogueRevision?: string;
}

/** What the writer accepts: a planner request, or a create that may still name templates. */
export type DocumentWriteRequest = DocumentChangeRequest | UnresolvedCreateRequest;

export interface FolderRequest {
  readonly action: 'folder';
  readonly path: string;
}

export type StructuralTarget =
  | { readonly kind: 'document'; readonly documentId: string }
  | { readonly kind: 'folder'; readonly path: string };

export interface RenameRequest {
  readonly action: 'rename';
  readonly target: StructuralTarget;
  readonly name: string;
  readonly expectedRevision: string;
}

export interface MoveRequest {
  readonly action: 'move';
  readonly target: StructuralTarget;
  /** `''` is the Specification root. */
  readonly targetFolder: string;
  readonly expectedRevision: string;
}

export interface DeleteRequest {
  readonly action: 'delete';
  readonly target: StructuralTarget;
  readonly expectedRevision: string;
}

export interface ClassifyRequest {
  readonly action: 'classify';
  readonly documentId: string;
  readonly type: string;
  readonly expectedRevision: string;
}

export interface RetypeRequest {
  readonly action: 'retype';
  readonly documentId: string;
  readonly type: string;
  readonly expectedRegistryRevision: string;
  readonly catalogueRevision?: string;
}

export interface AuthoringRequest {
  readonly action: 'authoring';
  readonly documentId: string;
  readonly state: import('@nevo/specflow-contracts/documents').DocumentAuthoringState;
  readonly expectedRevision: string;
  readonly expectedAuthoringRevision: string;
}

/**
 * Accept the initial content of a registered document as it is: its registry entry drops
 * `baselineRevision`, so its content state is no longer `baseline`. The bytes never change.
 */
export interface AcceptInitialRequest {
  readonly action: 'accept-initial';
  readonly documentId: string;
  readonly expectedRevision: string;
}

export interface PutFile {
  /** Relative to the container root. */
  readonly path: string;
  readonly content: Uint8Array;
  /** Where the content comes from; its `ref` is opaque to the Engine. */
  readonly origin: DocumentOrigin;
}

export interface PutEntry extends PutFile {
  /** Required for a new document; a registered one keeps its own. */
  readonly type?: string;
  /**
   * Every file the document brings along, such as the photographs of a mock: registered with its
   * type and removed again by a later put of the document that neither brings nor `uses` it. Absent for
   * a document that never brings files.
   */
  readonly files?: readonly PutFile[];
  /** Paths the content still shows without bringing them again: such files stay as they are. */
  readonly uses?: readonly string[];
}

/** Give documents this content, whether they exist or not (`./put.ts`). Never a client's request. */
export interface PutRequest {
  readonly action: 'put';
  readonly documents: readonly PutEntry[];
}

export type StructuralRequest = RenameRequest | MoveRequest | DeleteRequest | ClassifyRequest;

export type DocumentChangeRequest =
  | SaveRequest
  | SaveAllRequest
  | CreateRequest
  | FolderRequest
  | PutRequest
  | StructuralRequest
  | RetypeRequest
  | AuthoringRequest
  | AcceptInitialRequest;

function invalid(message: string): Error {
  return documentChangeError('operation-invalid', message);
}

/**
 * The flat wire shape of rename, move, delete, classify, authoring and accept-initial as one request
 * per action. Which fields apply to which action is decided here: a missing required field and a
 * field that does not belong are both `DOCUMENT_OPERATION_INVALID`.
 */
export function normalizeDocumentOperationInput(
  input: DocumentOperationInput,
): StructuralRequest | RetypeRequest | AuthoringRequest | AcceptInitialRequest {
  const target = targetOf(input);
  if (input.action === 'retype') {
    if (
      target.kind !== 'document' ||
      input.type === undefined ||
      input.expectedRegistryRevision === undefined ||
      input.name !== undefined ||
      input.targetFolder !== undefined ||
      input.state !== undefined ||
      input.expectedAuthoringRevision !== undefined ||
      input.expectedRevision !== undefined
    ) {
      throw invalid('Retype requires a document, type and registry revision only.');
    }

    return {
      action: 'retype',
      documentId: target.documentId,
      type: input.type,
      expectedRegistryRevision: input.expectedRegistryRevision,
      ...(input.catalogueRevision !== undefined
        ? { catalogueRevision: input.catalogueRevision }
        : {}),
    };
  }

  if (input.expectedRegistryRevision !== undefined || input.catalogueRevision !== undefined) {
    throw invalid('Registry or catalogue revision fields do not apply to this action.');
  }

  if (input.expectedRevision === undefined) {
    throw invalid('"expectedRevision" is required for this action.');
  }

  const expectedRevision = input.expectedRevision;

  if (input.action === 'authoring') {
    if (
      target.kind !== 'document' ||
      input.state === undefined ||
      input.expectedAuthoringRevision === undefined ||
      input.name !== undefined ||
      input.type !== undefined ||
      input.targetFolder !== undefined
    ) {
      throw invalid('Authoring requires a document, state and metadata revision only.');
    }

    return {
      action: 'authoring',
      documentId: target.documentId,
      state: input.state,
      expectedRevision,
      expectedAuthoringRevision: input.expectedAuthoringRevision,
    };
  }

  if (input.state !== undefined || input.expectedAuthoringRevision !== undefined) {
    throw invalid('Authoring fields do not apply to this action.');
  }

  if (input.action === 'accept-initial') {
    if (
      target.kind !== 'document' ||
      input.name !== undefined ||
      input.type !== undefined ||
      input.targetFolder !== undefined
    ) {
      throw invalid('Accepting the initial content needs a document and its revision only.');
    }

    return {
      action: 'accept-initial',
      documentId: target.documentId,
      expectedRevision,
    };
  }

  const unexpected = (...fields: ('name' | 'targetFolder' | 'type')[]): void => {
    for (const field of fields) {
      if (input[field] !== undefined) {
        throw invalid(`"${field}" does not apply to ${input.action}.`);
      }
    }
  };

  switch (input.action) {
    case 'rename':
      unexpected('targetFolder', 'type');
      if (input.name === undefined) {
        throw invalid('"name" is required to rename.');
      }

      return {
        action: 'rename',
        target,
        name: input.name,
        expectedRevision,
      };
    case 'move':
      unexpected('name', 'type');
      if (input.targetFolder === undefined) {
        throw invalid('"targetFolder" is required to move.');
      }

      return {
        action: 'move',
        target,
        targetFolder: input.targetFolder,
        expectedRevision,
      };
    case 'delete':
      unexpected('name', 'targetFolder', 'type');

      return { action: 'delete', target, expectedRevision };
    case 'classify':
      unexpected('name', 'targetFolder');
      if (target.kind !== 'document') {
        throw invalid('Only a document can be classified.');
      }

      if (input.type === undefined) {
        throw invalid('"type" is required to classify.');
      }

      return {
        action: 'classify',
        documentId: target.documentId,
        type: input.type,
        expectedRevision,
      };
    default: {
      const exhaustive: never = input.action;

      return exhaustive;
    }
  }
}

function targetOf(input: DocumentOperationInput): StructuralTarget {
  switch (input.kind) {
    case 'document':
      if (input.documentId === undefined || input.path !== undefined) {
        throw invalid('A document target is named by "documentId" only.');
      }

      return { kind: 'document', documentId: input.documentId };
    case 'folder':
      if (input.path === undefined || input.documentId !== undefined) {
        throw invalid('A folder target is named by "path" only.');
      }

      return { kind: 'folder', path: input.path };
    default: {
      const exhaustive: never = input.kind;

      return exhaustive;
    }
  }
}
