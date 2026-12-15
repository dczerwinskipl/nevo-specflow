import { describe, expect, it } from 'vitest';
import { turnEndOf } from './turn-end';

describe('turnEndOf', () => {
  it('names the cause from the outcome, the code and the stable reason only', () => {
    const failed = (error: { code: string; reason?: string }) =>
      turnEndOf({ outcome: 'failed', error: { message: 'any text', ...error } }, false);

    expect(turnEndOf({ outcome: 'cancelled' }, false)).toEqual({ cause: 'owner-stopped' });
    expect(turnEndOf({ outcome: 'interrupted' }, false)).toEqual({ cause: 'runtime-interrupted' });
    expect(failed({ code: 'PROVIDER_AUTH_REQUIRED' })).toEqual({ cause: 'provider-auth' });
    expect(failed({ code: 'PROCESS_STOPPED' })).toEqual({ cause: 'process-stopped' });
    expect(failed({ code: 'PROVIDER_FAILED' })).toEqual({ cause: 'provider-error' });
    expect(failed({ code: 'TURN_CONFLICT' })).toEqual({ cause: 'failed' });
    expect(turnEndOf({ outcome: 'failed' }, false)).toEqual({ cause: 'failed' });
  });
  it('keeps the provider limit with its reset only as recorded', () => {
    const limit = { kind: 'usage' as const, resetsAt: '2026-12-15T18:00:00.000Z' };
    expect(
      turnEndOf(
        {
          outcome: 'failed',
          error: { code: 'PROVIDER_FAILED', message: 'm', reason: 'provider-limit', limit },
        },
        false,
      ),
    ).toEqual({ cause: 'provider-limit', limit });
    expect(
      turnEndOf(
        {
          outcome: 'failed',
          error: { code: 'PROVIDER_FAILED', message: 'm', reason: 'provider-limit' },
        },
        false,
      ),
    ).toEqual({ cause: 'provider-limit', limit: { kind: 'unspecified' } });
  });
  it('reads a completed Turn as no result, never as an error, and explains nothing after a proposal', () => {
    expect(turnEndOf({ outcome: 'completed' }, false)).toEqual({ cause: 'no-result' });
    expect(turnEndOf({ outcome: 'completed' }, true)).toBeUndefined();
  });
});
