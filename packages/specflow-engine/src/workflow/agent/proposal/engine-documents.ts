import type { SpecFlowEngine } from '../../../application';
import { applyDocumentChange, applyTaskDocumentChange } from '../../../specs/documents/api';
import { classifyContent, extensionOf } from '../../../specs/documents/content-kinds';
import { contentStateOf } from '../../../specs/documents/content-state';
import { decodeText } from '../../../specs/documents/file-analysis';
import { admitDocumentChange } from '../../../specs/documents/write/admission';
import type { FinishDocumentsPort, PlannedFinishDocuments } from './with-documents';

/** The document writer of an opened Engine, as an agent's finish uses it. */
export function engineFinishDocuments(engine: SpecFlowEngine): FinishDocumentsPort {
  return {
    async plan({ scope, operationId, documents, ownedExecution }) {
      const { plan, snapshot } = await admitDocumentChange(
        engine,
        scope,
        { action: 'put', documents },
        { operationId, ownedExecution },
      );
      const registry = (plan.registry ?? snapshot.manifest).documents;
      const content = new Map(documents.map((document) => [document.path, document.content]));

      return {
        directory: plan.directory,
        documents: plan.documents.map(
          ({ id, path, sha256 }): PlannedFinishDocuments['documents'][number] => {
            const bytes = content.get(path)!;
            const entry = registry.find((document) => document.id === id)!;

            return {
              id,
              type: entry.type,
              present: true,
              ...(classifyContent(extensionOf(path), bytes).kind === 'text'
                ? { text: decodeText(bytes) }
                : {}),
              ...(contentStateOf(entry, sha256) === 'baseline' ? { baseline: true as const } : {}),
            };
          },
        ),
      };
    },
    async write({ scope, operationId, documents, ownedExecution }) {
      const request = { action: 'put' as const, documents };
      const result =
        scope.kind === 'task'
          ? await applyTaskDocumentChange(
              engine,
              scope.specId,
              scope.taskId,
              operationId,
              request,
              { ownedExecution },
            )
          : await applyDocumentChange(engine, scope.specId, operationId, request, {
              ownedExecution,
            });

      return result.documents.map(({ id, path, type }) => ({
        path,
        // A put registers every document it writes, so each has a type.
        type: type!,
        replaced: !result.allocatedIds.includes(id),
      }));
    },
  };
}
