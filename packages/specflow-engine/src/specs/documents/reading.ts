/**
 * Filesystem read side of the documents slice: the document tree, one document as JSON, the
 * registered document summaries and the raw stream. Kept apart from `./index` because the tree
 * reader depends on the archetype catalogue, which itself imports the pure primitives.
 */
export {
  readSpecificationDocument,
  readTaskDocument,
  readTaskDocumentPrefix,
} from './document-reader';
export {
  readTaskDocuments,
  type TaskDocumentListing,
  type TaskDocuments,
} from './task-document-reader';
export {
  openSpecificationDocument,
  openTaskDocument,
  readDocumentPictures,
  type DocumentPicture,
  type OpenedDocument,
  type OpenedDocumentMetadata,
} from './open';
export type { DocumentReadOptions } from './read-options';
export { readRegisteredFiles, type RegisteredFile, type RegisteredFiles } from './registered-files';
export { readRegisteredDocumentSummaries, type RegisteredDocumentSummary } from './summaries';
export { readSpecificationDocumentTree } from './tree-reader';
/** The pure projection the tree reader applies to what it observed (no I/O). */
export { projectDocumentTree, type ObservedFile, type PolicyReason } from './projection';
export { readSpecificationUncommitted } from './uncommitted-reader';
export {
  DOCUMENT_ROW_PENDING_AFTER_MS,
  listDocumentOperationRows,
  readDocumentOperationStatus,
  type DocumentChangeListingRow,
  type OperationStatusOptions,
} from './reads';
