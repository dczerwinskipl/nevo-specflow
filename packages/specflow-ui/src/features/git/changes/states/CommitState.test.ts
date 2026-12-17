import { describe, expect, it } from 'vitest';
import { ApiError } from '../../../../api';
import { commitStateOf } from './CommitState';

function apiError(kind: 'not-found' | 'forbidden' | 'unavailable', status: number, code: string) {
  return new ApiError({
    kind,
    operation: 'git.changes',
    outcome: 'not-applied',
    retryable: kind === 'unavailable',
    status,
    code,
  });
}

describe('commitStateOf', () => {
  it('reads only a missing commit as not in the repository', () => {
    expect(commitStateOf(apiError('not-found', 404, 'COMMIT_NOT_FOUND'))).toBe('not-found');
    expect(commitStateOf(apiError('not-found', 404, 'SPEC_NOT_FOUND'))).toBe('unavailable');
    expect(commitStateOf(apiError('not-found', 404, 'NOT_FOUND'))).toBe('unavailable');
  });

  it('reads a refusal as denied and anything else as unavailable', () => {
    expect(commitStateOf(apiError('forbidden', 403, 'FORBIDDEN'))).toBe('denied');
    expect(commitStateOf(apiError('unavailable', 503, 'SPEC_SOURCE_UNAVAILABLE'))).toBe(
      'unavailable',
    );
    expect(commitStateOf(new Error('network'))).toBe('unavailable');
  });
});
