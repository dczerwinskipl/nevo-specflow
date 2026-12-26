import type {
  CreateDocumentsInput,
  DocumentContent,
  DocumentOperationInput,
  DocumentOperationResult,
  SaveInput,
  SaveResult,
} from '@nevo/specflow-contracts/documents';
import { ArtifactLimits } from '@nevo/specflow-contracts/sessions';
import type { TaskDocumentTree } from '@nevo/specflow-contracts/tasks';
import {
  applyTaskDocumentChange,
  normalizeDocumentOperationInput,
  openTaskDocument,
  readDocumentPictures,
  readTaskDocument,
  readTaskDocuments,
  type DocumentChangeResult,
  type DocumentPicture,
  type DocumentWriteOptions,
  type OpenedDocument,
  type SpecFlowEngine,
} from '@nevo/specflow-engine';

import { createRequestOf, savedDocument, written } from '../write/engine-write-source';

/**
 * The documents of one Task (Task-scoped Documents): its registry in `task.yaml` and the files of
 * its folder. Every rule (paths, revisions, the undeletable `task.md`, pending changes of the Task
 * resource) is the Engine's; a Task its Specification does not list is `DOCUMENT_NOT_FOUND`.
 */
export interface TaskDocumentSource {
  tree(specId: string, taskId: string): Promise<TaskDocumentTree>;
  read(
    specId: string,
    taskId: string,
    documentId: string,
    revision?: string,
  ): Promise<DocumentContent>;
  /** Raw bytes, as `DocumentReadSource.open`; absent in the demo, whose Tasks have only text. */
  open?(specId: string, taskId: string, documentId: string): Promise<OpenedDocument>;
  /** The images at `paths`, relative to the Task folder, as `DocumentReadSource.pictures`. */
  pictures?(
    specId: string,
    taskId: string,
    paths: readonly string[],
  ): Promise<ReadonlyMap<string, DocumentPicture>>;
  save(specId: string, taskId: string, documentId: string, input: SaveInput): Promise<SaveResult>;
  create(
    specId: string,
    taskId: string,
    input: CreateDocumentsInput,
  ): Promise<DocumentOperationResult>;
  /** rename, move and delete of a Task document. */
  operate(
    specId: string,
    taskId: string,
    input: DocumentOperationInput,
  ): Promise<DocumentOperationResult>;
}

/** The production source: a thin pass-through to the Engine. */
export function createEngineTaskDocumentSource(
  engine: SpecFlowEngine,
  options: { readonly write?: DocumentWriteOptions } = {},
): TaskDocumentSource {
  // `actions` reads the Specification's open commits: only the tree a client reads needs them.
  const tree = async (
    specId: string,
    taskId: string,
    actions = true,
  ): Promise<TaskDocumentTree> => {
    const listing = await readTaskDocuments(engine, specId, taskId, { actions });

    return {
      taskId: listing.taskId,
      registryRevision: listing.registryRevision,
      capabilities: { save: listing.writable, organize: listing.writable },
      documents: listing.documents.map((document) => ({
        id: document.id,
        path: document.path,
        ...(document.type !== undefined ? { type: document.type } : {}),
        classification: document.classification,
        required: document.required,
        ...(document.contentState !== undefined ? { contentState: document.contentState } : {}),
        ...(document.origin !== undefined ? { origin: { ...document.origin } } : {}),
        ...(document.actions
          ? {
              actions: {
                acceptInitial: { ...document.actions.acceptInitial },
                retype: { ...document.actions.retype },
              },
            }
          : {}),
        ...(document.file ? { file: { ...document.file } } : {}),
      })),
    };
  };

  const operationResult = async (
    specId: string,
    taskId: string,
    result: DocumentChangeResult,
  ): Promise<DocumentOperationResult> => ({
    operationId: result.operationId,
    // The registry revision after the write (the Task's `document-tree` reports the same value).
    revision: (await tree(specId, taskId, false)).registryRevision,
    documents: written(result),
    removedDocumentIds: [...result.removedDocumentIds],
    folders: [...result.folders],
    commit: result.commit,
  });

  return {
    tree,
    read: (specId, taskId, documentId, revision) =>
      readTaskDocument(engine, specId, taskId, documentId, {
        ...(revision !== undefined ? { revision } : {}),
      }),
    open: (specId, taskId, documentId) => openTaskDocument(engine, specId, taskId, documentId),
    pictures: (specId, taskId, paths) =>
      readDocumentPictures(
        engine,
        { kind: 'task', specId, taskId },
        paths,
        ArtifactLimits.pictureBytes,
      ),
    async save(specId, taskId, documentId, input) {
      const result = await applyTaskDocumentChange(
        engine,
        specId,
        taskId,
        input.operationId,
        {
          action: 'save',
          documentId,
          content: input.content,
          expectedRevision: input.expectedRevision,
        },
        options.write,
      );

      return {
        operationId: result.operationId,
        document: savedDocument(result),
        commit: result.commit,
      };
    },
    async create(specId, taskId, input) {
      return operationResult(
        specId,
        taskId,
        await applyTaskDocumentChange(
          engine,
          specId,
          taskId,
          input.operationId,
          createRequestOf(input),
          options.write,
        ),
      );
    },
    async operate(specId, taskId, input) {
      return operationResult(
        specId,
        taskId,
        await applyTaskDocumentChange(
          engine,
          specId,
          taskId,
          input.operationId,
          normalizeDocumentOperationInput(input),
          options.write,
        ),
      );
    },
  };
}
