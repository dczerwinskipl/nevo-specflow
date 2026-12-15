import type { DocumentOperationStatus, DocumentTree } from '@nevo/specflow-contracts/documents';
import { documentTreeFixture } from '../../../../test-support/documents/fixtures';

/** Fixtures of a failed document commit: the tree that reports it and its operation status. */
export const SPEC = 'sso-sign-in';
export const OPERATION = '5f0c7a8e-3b2d-4c1e-9a6f-2d8b7e4c1a90';

/** Two documents covered by one failed commit; `recoveryRequired` for one that needs recovery. */
export function failedTree(recoveryRequired = false): DocumentTree {
  const commit = {
    state: 'failed' as const,
    operationId: OPERATION,
    reason: recoveryRequired ? 'uncertain' : 'branch-changed',
    ...(recoveryRequired ? { recoveryRequired: true } : {}),
  };

  return documentTreeFixture({
    folders: ['notes'],
    documents: [
      { id: 'overview', path: 'overview.md', protected: true },
      { id: 'requirements', path: 'requirements.md', commit },
      { id: 'decisions', path: 'notes/decisions.md', commit },
    ],
  });
}

/** A failed commit that retry or abandon resolve. */
export function failedStatus(
  fields: Partial<DocumentOperationStatus> = {},
): DocumentOperationStatus {
  return {
    operationId: OPERATION,
    specId: SPEC,
    action: 'save-all',
    documentIds: ['requirements', 'decisions'],
    createdAt: '2026-12-15T09:12:00.000Z',
    commit: { state: 'failed', reason: 'branch-changed' },
    stage: 'commit-failed',
    actions: {
      retry: { available: true },
      abandon: { available: true },
      recover: { available: false },
    },
    ...fields,
  };
}

/** A commit whose outcome SpecFlow cannot tell: only `recover` resolves it. */
export function recoveryStatus(
  fields: Partial<DocumentOperationStatus> = {},
): DocumentOperationStatus {
  return failedStatus({
    commit: { state: 'failed', reason: 'uncertain', recoveryRequired: true },
    stage: 'recovery-required',
    actions: {
      retry: { available: false },
      abandon: { available: false },
      recover: { available: true },
    },
    ...fields,
  });
}
