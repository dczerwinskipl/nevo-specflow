import { describe, expect, it } from 'vitest';

import { modeForStartAuthorization } from './routes';

describe('Start Turn authorization mode', () => {
  it('authorizes the queued owner message mode instead of the currently running Turn mode', () => {
    expect(modeForStartAuthorization('unrestricted', 'read-only', 'read-only')).toBe(
      'unrestricted',
    );
  });

  it('falls back to the active Turn mode, then the saved Session mode', () => {
    expect(modeForStartAuthorization(undefined, 'workspace-write', 'read-only')).toBe(
      'workspace-write',
    );
    expect(modeForStartAuthorization(undefined, undefined, 'read-only')).toBe('read-only');
  });
});
