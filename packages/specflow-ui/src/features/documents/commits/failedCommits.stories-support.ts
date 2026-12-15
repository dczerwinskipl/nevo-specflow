import type { DocumentOperationStatus, DocumentTree } from '@nevo/specflow-contracts/documents';
import { documentTreeFixture } from '../../../../test-support/documents/fixtures';
import type { OperationList, OperationListItem } from '../../../shared/operations/operationList';

/**
 * Fixtures of a failed document commit: the tree that reports it, the operation list that names it
 * and its operation status.
 */
export const SPEC = 'sso-sign-in';
export const OPERATION = '5f0c7a8e-3b2d-4c1e-9a6f-2d8b7e4c1a90';
/** A failed delete of this Specification: the tree marks no document for it. */
export const UNMARKED = '6a1d8b9f-4c3e-4d2f-8b7a-3e9c8f5d2b01';

/** Two documents covered by one failed commit; `recoveryRequired` for one that needs recovery. */
export function failedTree(recoveryRequired = false): DocumentTree {
  const commit = {
    state: 'failed' as const,
    operationId: OPERATION,
    reason: recoveryRequired ? 'uncertain' : 'branch-changed',
    ...(recoveryRequired ? { recoveryRequired: true } : {}),
  };

  return documentTreeFixture({
    commits: { pending: 0, failed: 1, recoveryRequired: recoveryRequired ? 1 : 0 },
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

/** A row of the document operation list. */
export function operationRow(
  operationId: string,
  fields: Partial<OperationListItem> = {},
): OperationListItem {
  return {
    operationId,
    kind: 'document-change',
    status: 'failed',
    subject: { specId: SPEC, slug: SPEC },
    updatedAt: '2026-12-15T09:12:00.000Z',
    ...fields,
  };
}

/** The operation list of the checkout: this Specification's failed operation, and others'. */
export function failedOperations(
  recoveryRequired = false,
  rows: readonly OperationListItem[] = [],
): OperationList {
  const items = [
    operationRow(OPERATION, { status: recoveryRequired ? 'recovery-required' : 'failed' }),
    ...rows,
  ];

  return {
    items,
    counts: {
      inProgress: 0,
      recoveryRequired: items.filter((item) => item.status === 'recovery-required').length,
      failed: items.filter((item) => item.status === 'failed').length,
      completed: 0,
    },
    truncated: false,
    generatedAt: '2026-12-15T09:13:00.000Z',
  };
}
