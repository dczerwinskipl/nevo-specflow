import type { HttpRequestClient } from '@nevo/http-client';
import type {
  ArchetypeCatalogue,
  CreateDocumentsInput,
  DocumentContent,
  DocumentOperationInput,
  DocumentOperationResult,
  DocumentOperationStatus,
  DocumentRecoverMode,
  DocumentTree,
  FolderInput,
  SaveInput,
  SaveResult,
} from '@nevo/specflow-contracts/documents';

import type { OperationList } from '../../shared/operations/operationList';
import { parseTaskDocumentScope } from './read-model/documentScope';

/** The route prefix of a documents scope: a Specification, or a Task of it. */
export function scopePath(scope: string): string {
  const task = parseTaskDocumentScope(scope);

  return `/api/specs/${encodeURIComponent(task?.specId ?? scope)}${
    task ? `/tasks/${encodeURIComponent(task.taskId)}` : ''
  }`;
}

const specPath = scopePath;

export interface DocumentApi {
  getDocument(
    specId: string,
    documentId: string,
    signal?: AbortSignal,
    revision?: string,
  ): Promise<DocumentContent>;
}

/** Document reads use the real routes in every Runtime (the demo Runtime serves them too). */
export function createRuntimeDocumentApi(http: HttpRequestClient): DocumentApi {
  return {
    getDocument: (specId, documentId, signal, revision) =>
      http.get<DocumentContent>(
        `${specPath(specId)}/documents/${encodeURIComponent(documentId)}${revision === undefined ? '' : `?revision=${encodeURIComponent(revision)}`}`,
        { signal },
      ),
  };
}

/**
 * URL of a document's bytes (`GET .../raw`): a download link, or an image source with
 * `documentImageUrl`. Served with the safe headers of the contract in every Runtime.
 */
export function documentRawUrl(scope: string, documentId: string, download = false): string {
  return `${scopePath(scope)}/documents/${encodeURIComponent(documentId)}/raw${download ? '?download=1' : ''}`;
}

/**
 * The source of a document shown as a picture. A page reuses a picture it has shown at the same
 * address without asking for it again, so the address changes with the content.
 */
export function documentImageUrl(
  scope: string,
  { id, revision }: Pick<DocumentContent, 'id' | 'revision'>,
): string {
  return `${documentRawUrl(scope, id)}?v=${encodeURIComponent(revision)}`;
}

/** URL of an HTML document as the document of a sandboxed frame (`GET .../framed`), for nothing else. */
export function documentFrameUrl(scope: string, documentId: string): string {
  return `${scopePath(scope)}/documents/${encodeURIComponent(documentId)}/framed`;
}

/** The body of a folder creation (`FolderInput`, the same in the demo). */
export type CreateFolderInput = FolderInput;

/**
 * The commit of one document operation, read and resolved through the routes the CLI's
 * `specs documents status|retry|abandon|recover` mirror (`reference.api.specification-documents`).
 * Each answer is the operation's status after the action; the Engine decides what is allowed.
 */
export interface DocumentCommitsApi {
  /**
   * The failed and recovery-required document operations of one Specification
   * (`GET /api/specs/document-operations?specId=…&status=failed,recovery-required&limit=50`), with
   * `truncated` when there are more.
   */
  failedOperations(specId: string, signal?: AbortSignal): Promise<OperationList>;
  status(
    specId: string,
    operationId: string,
    signal?: AbortSignal,
  ): Promise<DocumentOperationStatus>;
  retry(specId: string, operationId: string): Promise<DocumentOperationStatus>;
  abandon(specId: string, operationId: string): Promise<DocumentOperationStatus>;
  recover(
    specId: string,
    operationId: string,
    mode: DocumentRecoverMode,
  ): Promise<DocumentOperationStatus>;
}

/**
 * Port of the document explorer and editor: the tree read and the write operations, all in the
 * shapes of the documents contract (`@nevo/specflow-contracts/documents`). Every write carries its
 * `operationId` (idempotency key).
 */
export interface DocumentsApi {
  /**
   * The writes are an emulation (the demo Runtime): the workspace explains the demo's scope. A
   * project Runtime's adapter is not emulated.
   */
  readonly emulated: boolean;
  documentTree(specId: string, signal?: AbortSignal): Promise<DocumentTree>;
  /**
   * The archetype catalogue the Specifications were created from: the type titles, `useWhen` and
   * instructions the tree and the New document / Assign type chooser show (texts as delivered).
   */
  catalogue(signal?: AbortSignal): Promise<ArchetypeCatalogue>;
  operateDocument(specId: string, input: DocumentOperationInput): Promise<DocumentOperationResult>;
  addDocuments(specId: string, input: CreateDocumentsInput): Promise<DocumentOperationResult>;
  addFolder(specId: string, input: CreateFolderInput): Promise<DocumentOperationResult>;
  save(specId: string, documentId: string, input: SaveInput): Promise<SaveResult>;
  /**
   * The commits of document operations (project Runtime). Absent in the demo, whose tree never
   * reports a failed commit.
   */
  readonly commits?: DocumentCommitsApi;
}

/** The document tree read, the same route in the demo and the project Runtime. */
export const documentTreePath = (specId: string) => `${specPath(specId)}/document-tree`;
