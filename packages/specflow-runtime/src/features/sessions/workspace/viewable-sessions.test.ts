import { expect, it, vi } from 'vitest';

import type { SessionsRuntime } from '../feature';
import { storeViewableSessions } from './viewable-sessions';

it('names a Session by its own scope, standalone ones too, and none that is unknown', async () => {
  const call = vi.fn(() =>
    Promise.resolve([
      { sessionId: 'standalone', projectId: 'p' },
      { sessionId: 'other', projectId: 'p', specId: 'hidden' },
      { sessionId: 'own', projectId: 'p', specId: 'shown' },
    ]),
  );
  const authz = {
    can: ({ scope = {} }: { scope?: Readonly<Record<string, string>> }) =>
      !('specId' in scope && scope.specId === 'hidden'),
  };
  const asked = ['own', 'other', 'gone', 'standalone', 'own'];
  const viewable = (runtime: object) =>
    storeViewableSessions(runtime as SessionsRuntime)(authz, asked);

  expect(await viewable({ coordinator: { store: { call } } })).toEqual(['own', 'standalone']);
  expect(await viewable({ coordinator: undefined })).toEqual([]);
});
