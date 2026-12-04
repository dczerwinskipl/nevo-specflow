import type {
  DocumentAuthoring,
  DocumentAuthoringRecord,
} from '@nevo/specflow-contracts/documents';
import { sha256Hex } from '../hash';

export function isDocumentAuthoringRecord(value: unknown): value is DocumentAuthoringRecord {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }

  const record = value as Record<string, unknown>;

  return (
    Object.keys(record).length === 2 &&
    (record.state === 'draft' || record.state === 'ready') &&
    typeof record.generation === 'string' &&
    /^[a-f0-9]{64}$/u.test(record.generation)
  );
}

export function authoringOf(record: DocumentAuthoringRecord | undefined): DocumentAuthoring {
  return {
    ...(record ? { state: record.state } : {}),
    revision: sha256Hex(JSON.stringify(record ? [record.state, record.generation] : null)),
  };
}

export function initialDocumentAuthoring(identity: string): DocumentAuthoringRecord {
  return { state: 'draft', generation: sha256Hex(identity) };
}
