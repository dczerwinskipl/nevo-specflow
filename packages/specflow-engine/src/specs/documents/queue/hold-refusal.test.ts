import { describe, expect, it } from 'vitest';

import { DocumentError } from '../../document-rules/errors';
import { documentCommitsPendingError } from './flush';

describe('the refusal of a failed-commit hold', () => {
  it('names manual commits first, at most 25 operations, with the total and the titles', () => {
    const changes = Array.from({ length: 30 }, (_, index) => ({
      operationId: `change-${index}`,
      kind: 'document-change' as const,
      specId: index === 0 ? 'spec-a' : 'spec-b',
    }));
    const manual = { operationId: 'manual-1', kind: 'manual-commit' as const };
    const operations = [...changes, manual];
    const error = documentCommitsPendingError(
      {
        workspaceId: 'w',
        cause: 'commit-failed',
        operationIds: operations.map((operation) => operation.operationId),
        operations,
      },
      new Map([['spec-a', 'Single sign-on']]),
    );

    expect(error).toBeInstanceOf(DocumentError);
    const details = (error as DocumentError).details;
    expect(details?.operationCount).toBe(31);
    expect(details?.operations).toHaveLength(25);
    expect(details?.operations?.[0]).toEqual(manual);
    expect(details?.operations?.[1]).toEqual({ ...changes[0], title: 'Single sign-on' });
    expect(details?.operations?.[2]).toEqual(changes[1]);
  });
});
