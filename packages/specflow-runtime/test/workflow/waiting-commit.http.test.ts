// A Git operation that starts as the owner presses Retry commit: the commit then waits, and the
// Runtime runs it again by itself (ADR 0047). The Engine's own tests cover the commit.
import {
  openAgentAttempts,
  retryAgentAttemptCommit,
  runAgentPostActions,
  type SpecFlowEngine,
} from '@nevo/specflow-engine';
import { afterEach, expect, it, vi } from 'vitest';

import { authCookieNames } from '../../src/features/auth/authentication/http/cookies';
import { InMemoryAuthenticationStore } from '../../src/features/auth/authentication/store/in-memory-store';
import { createRuntimeApp } from '../../src/server/app';
import { passwordConfig } from '../auth/support/config';

vi.mock('@nevo/specflow-engine', async (original) => ({
  ...(await original<typeof import('@nevo/specflow-engine')>()),
  openAgentAttempts: vi.fn(),
  // The start of the Runtime finds nothing to recover.
  recoverAgentAttempts: () => Promise.resolve({ failed: [] }),
  recoverOwnerCommits: () => Promise.resolve(),
  retryAgentAttemptCommit: vi.fn(),
  runAgentPostActions: vi.fn(),
}));

afterEach(() => void vi.useRealTimers());

it('runs a commit again that starts to wait as the owner retries it', async () => {
  vi.mocked(openAgentAttempts).mockImplementation((_engine, options) =>
    Promise.resolve({ finalize: { commitWaits: options?.commitWaits } } as never),
  );
  vi.mocked(retryAgentAttemptCommit).mockImplementation(({ finalize }) => {
    finalize.commitWaits?.('attempt-1');

    return Promise.resolve({ postActions: [] });
  });
  const store = new InMemoryAuthenticationStore();
  const session = store.createSession({
    userId: 'demo-user',
    authenticatedWith: { kind: 'password' },
  });
  const app = await createRuntimeApp(
    {
      ...passwordConfig(),
      authorization: { assignments: [{ userId: 'demo-user', role: 'developer', scope: {} }] },
    },
    {
      auth: { store },
      specs: { engine: { context: { project: { projectId: 'p' } } } as unknown as SpecFlowEngine },
    },
  );
  await app.ready();
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  const response = await app.inject({
    method: 'POST',
    url: '/api/specs/6f1d2c34-5b6a-4c7d-8e9f-0a1b2c3d4e5f/workflow/attempt-commit/retry',
    headers: { cookie: `${authCookieNames(passwordConfig().server.port).session}=${session}` },
    payload: { step: 'implement', attempt: 1 },
  });
  expect(response.statusCode).toBe(200);
  expect(runAgentPostActions).not.toHaveBeenCalled();

  await vi.advanceTimersByTimeAsync(60_000);
  expect(runAgentPostActions).toHaveBeenCalledWith(expect.anything(), 'attempt-1');
  await app.close();
});
