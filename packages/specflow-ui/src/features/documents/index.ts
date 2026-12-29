/**
 * Public API of the documents feature: the only module other features may import for document UI.
 * Cache keys are in `documents/read-model`.
 */
export { DocumentContent } from './content/DocumentContent';
export { documentReadingStack } from './content/documentReadingStack';
export { DocumentDescription, descriptionScrollOwner } from './description/DocumentDescription';
export { restoreScrollPosition } from './description/restoreScrollPosition';
export { TaskDocumentEditorHost, taskDocumentStack } from './task/TaskDocumentEditor';
export { taskDocumentScope } from './read-model/documentScope';
export { documentRelations, documentStateLabel } from './workflow/documentState';
export { draftsGateNeed, gateLabel, gateLine, isNotesGate } from './workflow/gateLabel';
export type { RestOfNotesGate } from './workflow/gateLabel';
export { useDocumentStateRow } from './workflow/useDocumentStateRow';
export { reasonFragment, reasonRemedy } from './catalogue/documentTypePolicy';
export { documentMutationError } from './mutationErrors';
