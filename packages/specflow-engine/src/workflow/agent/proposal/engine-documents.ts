import { randomUUID } from 'node:crypto';

import type { SpecFlowEngine } from '../../../application';
import {
  applyDocumentChange,
  applyTaskDocumentChange,
  resumeDocumentChange,
} from '../../../specs/documents/api';
import { containerDirectory } from '../../../specs/documents/changes/plan/container';
import { classifyContent, extensionOf } from '../../../specs/documents/content-kinds';
import { contentStateOf } from '../../../specs/documents/content-state';
import { decodeText } from '../../../specs/documents/file-analysis';
import { admitDocumentChange } from '../../../specs/documents/write/admission';
import { findDocumentChangeJournal } from '../../../specs/documents/write/journal-store';
import { openDocumentWritesOf } from '../finalize/open-writes';
import {
  withNothingWritten,
  type FinishDocumentsPort,
  type PlannedFinishDocuments,
} from './with-documents';

/** The written documents an agent named, without the files they bring along. */
const handedOver = <T extends { readonly path: string }>(
  named: readonly { readonly path: string }[],
  written: readonly T[],
): readonly T[] => written.filter(({ path }) => named.some((document) => document.path === path));

/** The document writer of an opened Engine, as an agent's finish uses it. */
export function engineFinishDocuments(engine: SpecFlowEngine): FinishDocumentsPort {
  return {
    async completeOpen(ownedExecution) {
      for (const id of await openDocumentWritesOf(engine.context, ownedExecution.operationId)) {
        await resumeDocumentChange(engine, id, { ownedExecution });
      }
    },
    async plan({ scope, documents, ownedExecution }) {
      const { plan, snapshot } = await admitDocumentChange(
        engine,
        scope,
        { action: 'put', documents },
        { ownedExecution },
      );
      const registry = (plan.registry ?? snapshot.manifest).documents;
      const content = new Map(documents.map((document) => [document.path, document.content]));

      return {
        directory: plan.directory,
        documents: handedOver(documents, plan.documents).map(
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
    async write({ scope, documents, ownedExecution }) {
      const operationId = randomUUID();
      const request = { action: 'put' as const, documents };
      const options = { ownedExecution };
      const { specId } = scope;
      try {
        const result =
          scope.kind === 'task'
            ? await applyTaskDocumentChange(
                engine,
                specId,
                scope.taskId,
                operationId,
                request,
                options,
              )
            : await applyDocumentChange(engine, specId, operationId, request, options);
        const directory = containerDirectory(result.slug, scope);

        return handedOver(documents, result.documents).map(({ id, path, type }) => {
          const existing = result.changedPaths.includes(`${directory}/${path}`)
            ? 'replaced'
            : 'unchanged';

          return {
            path,
            // A put registers every document it writes, so each has a type.
            type: type!,
            outcome: result.allocatedIds.includes(id) ? 'created' : existing,
          };
        });
      } catch (error) {
        // Every write begins with its journal, so without one no file was touched.
        const journal = await findDocumentChangeJournal(engine.context, operationId).catch(
          () => 'unknown' as const,
        );

        throw journal === undefined ? withNothingWritten(error) : error;
      }
    },
  };
}
