import { expect, it } from 'vitest';

import { createRuntimeApp } from '../../src/server/app';
import { passwordConfig } from '../auth/support/config';

const ROUTE = '/api/specs/5d4a0e96-0e87-4a99-9b7c-5fbec16dc005/change-requests';
const COMMIT = 'a'.repeat(40);
const OPERATION = '5d4a0e96-0e87-4a99-9b7c-5fbec16dc006';

// The global endpoint policy (`server/endpoint-policy.ts`) is registered before the product routes:
// these routes, also the one that only reads memory, share its budget and have no limiter of their own.
it.each([
  [
    'the form of a new pull request',
    'GET',
    `${ROUTE}/new`,
    undefined,
    { code: 'ENGINE_UNAVAILABLE' },
  ],
  [
    'a new pull request',
    'POST',
    ROUTE,
    {
      operationId: OPERATION,
      branch: 'feature/a',
      head: COMMIT,
      base: 'main',
      title: 'A page',
      description: '',
      draft: false,
    },
    { code: 'ENGINE_UNAVAILABLE' },
  ],
  [
    'the stage of a creation',
    'GET',
    `${ROUTE}/new/${OPERATION}/stage`,
    undefined,
    { operationId: OPERATION, stage: 'unknown' },
  ],
  [
    'the text of a squash commit',
    'GET',
    `${ROUTE}/7/squash-message`,
    undefined,
    { code: 'BRANCH_UPDATE_UNAVAILABLE' },
  ],
  [
    'the branches of the project',
    'GET',
    '/api/repository',
    undefined,
    { remote: { name: 'origin' }, integration: { branch: 'develop' } },
  ],
  [
    'the pull requests of the project',
    'GET',
    '/api/repository/change-requests',
    undefined,
    { status: 'available', integration: { branch: 'develop' } },
  ],
  [
    'the commits to move to a new branch',
    'GET',
    '/api/repository/integration-branch/commits-move',
    undefined,
    { branch: 'develop', ahead: 2 },
  ],
  [
    'a move of these commits',
    'POST',
    '/api/repository/integration-branch/commits-move',
    { branch: 'develop', head: COMMIT, target: COMMIT, name: 'fix/a' },
    { code: 'ENGINE_UNAVAILABLE' },
  ],
  ['the end of a draft', 'POST', `${ROUTE}/7/ready`, undefined, { code: 'ENGINE_UNAVAILABLE' }],
  [
    'a merge',
    'POST',
    `${ROUTE}/7/merge`,
    {
      headCommit: COMMIT,
      base: 'main',
      via: 'merge',
      method: 'squash',
      commitTitle: 'A page (#7)',
      commitBody: '',
    },
    { code: 'ENGINE_UNAVAILABLE' },
  ],
] as const)(
  'answers %s within the budget, then 429 before the handler',
  async (_name, method, url, payload, answer) => {
    const config = passwordConfig();
    const app = await createRuntimeApp(
      {
        ...config,
        server: { ...config.server, rateLimit: { max: 1, timeWindowMs: 60_000 } },
        authentication: { ...config.authentication, mode: 'none' },
      },
      { dataMode: 'demo' },
    );
    const send = () => app.inject({ method, url, ...(payload ? { payload } : {}) });
    try {
      // The handler itself answers this in the demo, which has no Engine and not this Specification.
      expect((await send()).json()).toMatchObject(answer);
      const denied = await send();
      // Not the handler: the only code that asks the host does not run.
      expect(denied.statusCode).toBe(429);
      expect(denied.json()).toEqual({ statusCode: 429, error: 'rate_limited' });
      expect(denied.headers['retry-after']).toBeDefined();
      expect(denied.headers['cache-control']).toBe('no-store');
    } finally {
      await app.close();
    }
  },
);
