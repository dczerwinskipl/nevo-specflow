import type { SpecFlowEngine } from '@nevo/specflow-engine';

import type {
  OperationListConfig,
  OperationListSource,
  OperationProgressRegistry,
} from '../operations';
import { createOperationProgressRegistry } from '../operations';
import type { RuntimeFeature } from '../runtime-feature';
import type { ProjectIdSource } from '../specs';
import { documentContentEndpoint } from './content/endpoint';
import type { DocumentReadSource } from './content/document-read-source';
import { createEngineDocumentReadSource } from './content/engine-source';
import { rawDocumentEndpoint } from './content/raw-endpoint';
import { createEngineDocumentWriteSource } from './write/engine-write-source';
import {
  createDocumentOperationSource,
  createManualCommitOperationSource,
  registerDocumentOperationList,
} from './write/operation-list';
import { documentWriteEndpoint } from './write/routes';
import type { DocumentWriteSource } from './write/write-source';
import { taskDocumentRoutes } from './task/routes';
import {
  createEngineTaskDocumentSource,
  type TaskDocumentSource,
} from './task/task-document-source';

export interface DocumentsFeatureDependencies {
  /** Production composition: the Engine is the source of record. */
  engine?: SpecFlowEngine;
  /**
   * Explicit read source of the document tree, content and raw routes: the demo directories in demo
   * mode, a stub in tests. Wins over the Engine.
   */
  readSource?: DocumentReadSource;
  /** Explicit write source of the document write routes (the demo, tests). Wins over the Engine. */
  writeSource?: DocumentWriteSource;
  /**
   * What the document-operations list reads (the demo's own, tests). Wins over the Engine's document
   * and manual-commit sources.
   */
  operationSources?: readonly OperationListSource[];
  /** Explicit source of the Task document routes (the demo Tasks, tests). Wins over the Engine. */
  taskDocuments?: TaskDocumentSource;
  /** The Runtime's project when there is no Engine to read it from (demo); see `specScope`. */
  projectId?: ProjectIdSource;
  /** The document-operations list: the shared registry and the injectable clock and thresholds. */
  operations?: {
    registry?: OperationProgressRegistry;
    now?: () => Date;
    config?: Partial<OperationListConfig>;
  };
}

export function createDocumentsFeature(
  dependencies: DocumentsFeatureDependencies = {},
): RuntimeFeature {
  return {
    authorizationResources: [],
    register(app) {
      // An absent source is an unavailable source, never synthetic content.
      const source =
        dependencies.readSource ??
        (dependencies.engine ? createEngineDocumentReadSource(dependencies.engine) : undefined);
      const projectId: ProjectIdSource = () =>
        dependencies.projectId?.() ?? dependencies.engine?.context.project.projectId;
      app.register(documentContentEndpoint, { source, projectId });
      app.register(rawDocumentEndpoint, { source, projectId });
      // The documents of a Task: the Engine's, or the demo Tasks' (both serve the real routes).
      const taskDocuments =
        dependencies.taskDocuments ??
        (dependencies.engine ? createEngineTaskDocumentSource(dependencies.engine) : undefined);
      app.register(taskDocumentRoutes, {
        ...(taskDocuments ? { source: taskDocuments } : {}),
        projectId,
      });
      // Writes and the list of document operations need a source; without one they are unavailable.
      const writeSource =
        dependencies.writeSource ??
        (dependencies.engine ? createEngineDocumentWriteSource(dependencies.engine) : undefined);
      app.register(documentWriteEndpoint, {
        source: writeSource,
        projectId,
      });
      registerDocumentOperationList(app, {
        sources:
          dependencies.operationSources ??
          (dependencies.engine
            ? [
                createDocumentOperationSource(dependencies.engine),
                createManualCommitOperationSource(dependencies.engine),
              ]
            : undefined),
        projectId,
        registry: dependencies.operations?.registry ?? createOperationProgressRegistry(),
        ...(dependencies.operations?.config ? { config: dependencies.operations.config } : {}),
        ...(dependencies.operations?.now ? { now: dependencies.operations.now } : {}),
      });
    },
  };
}
