import { describe, expect, it } from 'vitest';
import { turnEndOf } from './turn-end';

describe('turnEndOf', () => {
  it('names the cause from the outcome, the code and the stable reason only', () => {
    const failed = (error: { code: string; reason?: string }) =>
      turnEndOf({ outcome: 'failed', error: { message: 'any text', ...error } }, false);

    expect(failed({ code: 'PROVIDER_AUTH_REQUIRED' })).toEqual({ cause: 'provider-auth' });
    expect(failed({ code: 'PROVIDER_FAILED' })).toEqual({ cause: 'provider-error' });
    expect(failed({ code: 'TURN_CONFLICT' })).toEqual({ cause: 'failed' });
    expect(failed({ code: 'TURN_CONFLICT', reason: 'git-operation-in-progress' })).toEqual({
      cause: 'git-operation-in-progress',
    });
    expect(turnEndOf({ outcome: 'failed' }, false)).toEqual({ cause: 'failed' });
  });
  it('reads a refused resume only from the adapter reason, never the text', () => {
    const failed = (error: { code: string; reason?: string; message: string }) =>
      turnEndOf({ outcome: 'failed', error }, false);

    expect(
      failed({ code: 'PROVIDER_UNAVAILABLE', reason: 'native-resume-refused', message: 'm' }),
    ).toEqual({ cause: 'native-resume-refused' });
    // The text alone never classifies it: without the adapter's reason it is a provider error.
    expect(
      failed({ code: 'PROVIDER_UNAVAILABLE', message: 'no rollout found for thread id x' }),
    ).toEqual({ cause: 'provider-error' });
  });
  it('reads a stop or an interruption as the stop request, the Runtime or the process only by its record', () => {
    const interrupted = (code?: string) =>
      turnEndOf(
        { outcome: 'interrupted', ...(code ? { error: { code, message: 'any text' } } : {}) },
        false,
      );

    // The stop request (`cancelRequested`) alone makes a cancelled Turn the owner's.
    expect(turnEndOf({ outcome: 'cancelled', stopRequested: true }, false)).toEqual({
      cause: 'owner-stopped',
    });
    // Cancelled by SpecFlow itself, e.g. after it lost the Session store.
    expect(turnEndOf({ outcome: 'cancelled' }, false)).toEqual({ cause: 'interrupted' });
    // Native-stop recovery and the restart settle / shutdown abort.
    expect(interrupted('PROCESS_STOPPED')).toEqual({ cause: 'process-stopped' });
    expect(interrupted('RUNTIME_STOPPED')).toEqual({ cause: 'runtime-interrupted' });
    // Codex and Antigravity native interrupted status, Claude's interrupted result, a Turn that
    // ended without a terminal outcome: nothing says who interrupted it.
    expect(interrupted()).toEqual({ cause: 'interrupted' });
    expect(interrupted('INTERRUPTED')).toEqual({ cause: 'interrupted' });
  });
  it('says who ended the process only when the Turn recorded SpecFlow or the provider', () => {
    const interrupted = (code: string, by: 'specflow' | 'provider' | 'owner' | 'unknown') =>
      turnEndOf({ outcome: 'interrupted', error: { code, message: 'm', stop: { by } } }, false);

    expect(interrupted('INTERRUPTED', 'specflow')).toEqual({
      cause: 'interrupted',
      stoppedBy: 'specflow',
    });
    expect(interrupted('PROCESS_STOPPED', 'provider')).toEqual({
      cause: 'process-stopped',
      stoppedBy: 'provider',
    });
    expect(interrupted('PROCESS_STOPPED', 'unknown')).toEqual({ cause: 'process-stopped' });
    // A stop request that ended the process, settled later on native-stop evidence.
    expect(interrupted('PROCESS_STOPPED', 'owner')).toEqual({ cause: 'owner-stopped' });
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
