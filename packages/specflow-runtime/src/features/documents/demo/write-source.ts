import type {
  DocumentOperationStatus,
  DocumentOperationStatusAction,
  UncommittedView,
} from '@nevo/specflow-contracts/documents';
import { DocumentError } from '@nevo/specflow-engine';

import type { DemoCatalogue } from '../../demo-catalogue';
import type { OperationListSource } from '../../operations';
import type { DocumentWriteSource } from '../write/write-source';
import { sha256 } from './model';
import type { DemoDocuments } from './operations';

/** The writer of every demo write: the Engine keys an operation by its id alone, not by caller. */
const WRITER = 'demo-documents';

interface OperationRecord {
  readonly specId: string;
  readonly action: DocumentOperationStatusAction;
  readonly documentIds: readonly string[];
  readonly createdAt: string;
}

/**
 * The demo's document operations: what the Specification's write routes need to answer a status
 * read. A demo write settles when it returns, so nothing here is ever waiting for attention.
 */
export interface DemoDocumentOperations {
  readonly source: DocumentWriteSource;
  /** The document-change source of the operation list: it lists nothing once the writes settled. */
  readonly operationSource: OperationListSource;
}

/**
 * `DocumentWriteSource` over the demo document directories. It answers every method as a
 * Git-disabled Engine source does: commit state `not-applicable` (`git-disabled`), an empty
 * uncommitted ledger, and the manual-commit, flush, retry and abandon answers of a project without
 * Git. The planners in `writes.ts` hold the document rules.
 */
export function createDemoDocumentWriteSource(
  documents: DemoDocuments,
  catalogue: DemoCatalogue,
  now: () => string = () => new Date().toISOString(),
): DemoDocumentOperations {
  const find = (specId: string) => catalogue.find(specId);
  const records = new Map<string, OperationRecord>();

  const known = async (specId: string) => {
    if (!(await documents.directory(specId, find))) {
      throw new DocumentError('DOCUMENT_NOT_FOUND', 'Unknown Specification.');
    }
  };

  /** Notes an operation once; a replay keeps its first record. */
  const record = <R>(
    specId: string,
    operationId: string,
    action: DocumentOperationStatusAction,
    documentIds: readonly string[],
    result: R,
  ): R => {
    if (!records.has(operationId)) {
      records.set(operationId, { specId, action, documentIds, createdAt: now() });
    }

    return result;
  };

  /** An operation of another Specification does not exist for the caller. */
  const statusOf = async (specId: string, operationId: string): Promise<DocumentOperationStatus> => {
    await known(specId);
    const found = records.get(operationId);
    if (found?.specId !== specId) {
      throw new DocumentError('DOCUMENT_OPERATION_NOT_FOUND', 'Unknown document operation.');
    }

    return {
      operationId,
      specId,
      action: found.action,
      documentIds: [...found.documentIds],
      createdAt: found.createdAt,
      commit: {
        state: 'not-applicable',
        reason: 'git-disabled',
        queuedAt: found.createdAt,
        settledAt: found.createdAt,
      },
      stage: 'completed',
      updatedAt: found.createdAt,
    };
  };

  /** Retry and abandon resolve a failed commit; a demo write never has one. */
  const settled = async (specId: string, operationId: string): Promise<never> => {
    await statusOf(specId, operationId);
    throw new DocumentError(
      'DOCUMENT_OPERATION_STATE_INVALID',
      'The operation has no commit to resolve.',
    );
  };

  const source: DocumentWriteSource = {
    async save(specId, documentId, input) {
      const result = await documents.save(WRITER, specId, documentId, input, find);

      return record(specId, result.operationId, 'save', [result.document.id], result);
    },
    async saveAll(specId, input) {
      const result = await documents.saveAll(WRITER, specId, input, find);

      return record(
        specId,
        result.operationId,
        'save-all',
        result.documents.map((document) => document.id),
        result,
      );
    },
    async create(specId, input) {
      const result = await documents.create(WRITER, specId, input, find);

      return record(
        specId,
        result.operationId,
        'create',
        result.documents.map((document) => document.id),
        result,
      );
    },
    async createFolder(specId, input) {
      const result = await documents.createFolder(WRITER, specId, input, find);

      return record(specId, result.operationId, 'folder', [], result);
    },
    async operate(specId, input) {
      const result = await documents.operate(WRITER, specId, input, find);

      return record(
        specId,
        result.operationId,
        input.action,
        [...result.documents.map((document) => document.id), ...result.removedDocumentIds],
        result,
      );
    },
    status: statusOf,
    retry: settled,
    abandon: settled,
    async flush(specId) {
      await known(specId);

      return { settled: true, pending: 0, failed: 0, committed: 0 };
    },
    async uncommitted(specId): Promise<UncommittedView> {
      await known(specId);

      return {
        ledgerRevision: sha256(''),
        policy: { documents: 'auto', source: 'default' },
        entries: [],
        queue: { pending: 0, failed: 0, recoveryRequired: 0 },
      };
    },
    async commit(specId) {
      await known(specId);
      throw new DocumentError('MANUAL_COMMIT_UNAVAILABLE', 'Git is disabled: nothing can be committed.', {
        cause: 'git-disabled',
      });
    },
  };

  return {
    source,
    // A demo write settles before it returns: no operation ever needs attention.
    operationSource: { kind: 'document-change', list: () => Promise.resolve([]) },
  };
}
