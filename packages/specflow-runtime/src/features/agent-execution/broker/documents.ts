import {
  DocumentError,
  readSpecificationDocument,
  readSpecificationDocumentTree,
  readTaskDocument,
  readTaskDocuments,
  resolveSpecificationForRead,
  type SpecFlowEngine,
} from '@nevo/specflow-engine';

import {
  createEngineDocumentWriteSource,
  createEngineTaskDocumentSource,
  type EngineDocumentWriteOptions,
} from '../../documents';
import type { BrokerDocuments } from './dispatch';

/** The text of the registered document at `path`; `undefined` when there is no such text. */
export async function registeredDocumentText(
  engine: SpecFlowEngine,
  specId: string,
  taskId: string | undefined,
  path: string,
): Promise<string | undefined> {
  const { documents } =
    taskId === undefined
      ? await readSpecificationDocumentTree(engine, specId)
      : await readTaskDocuments(engine, specId, taskId);
  const document = documents.find(
    (each) => each.path === path && each.classification === 'registered',
  );
  if (!document) {
    return undefined;
  }

  try {
    const { content } =
      taskId === undefined
        ? await readSpecificationDocument(engine, specId, document.id)
        : await readTaskDocument(engine, specId, taskId, document.id);

    return content;
  } catch (error) {
    // Its file is gone, or it is no text any more.
    if (error instanceof DocumentError) {
      return undefined;
    }

    throw error;
  }
}

/**
 * The broker's document writes: the Engine write source the document routes use, opened per call
 * with the Turn's owned execution (named here, in-process; never from the request).
 */
export function createEngineBrokerDocuments(
  engine: SpecFlowEngine,
  options: EngineDocumentWriteOptions = {},
): BrokerDocuments {
  const source = (owned: Parameters<BrokerDocuments['save']>[3]) =>
    createEngineDocumentWriteSource(engine, {
      ...options,
      write: { ...options.write, ownedExecution: owned },
    });
  // A Task subject's documents: the Task-document use case, as the same owned execution.
  const taskSource = (owned: Parameters<BrokerDocuments['save']>[3]) =>
    createEngineTaskDocumentSource(engine, { write: { ...options.write, ownedExecution: owned } });

  return {
    async workspaceOf(specId) {
      try {
        const specification = await resolveSpecificationForRead(engine, specId);

        return specification.status === 'available' ? specification.workspaceRoot : undefined;
      } catch {
        return undefined;
      }
    },
    create: (specId, input, owned, taskId) =>
      taskId === undefined
        ? source(owned).create(specId, input)
        : taskSource(owned).create(specId, taskId, input),
    save: (specId, documentId, input, owned, taskId) =>
      taskId === undefined
        ? source(owned).save(specId, documentId, input)
        : taskSource(owned).save(specId, taskId, documentId, input),
    operate: (specId, input, owned, taskId) =>
      taskId === undefined
        ? source(owned).operate(specId, input)
        : taskSource(owned).operate(specId, taskId, input),
  };
}
