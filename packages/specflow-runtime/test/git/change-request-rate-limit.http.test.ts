import { expect, it } from 'vitest';

import { createRuntimeApp } from '../../src/server/app';
import { passwordConfig } from '../auth/support/config';

const ROUTE = '/api/specs/5d4a0e96-0e87-4a99-9b7c-5fbec16dc005/change-requests';
const COMMIT = 'a'.repeat(40);
const OPERATION = '5d4a0e96-0e87-4a99-9b7c-5fbec16dc006';
const NAMED = '/api/repository/branch';
const QUERY = '?branch=feature/a';
const SEEN = { branch: 'feature/a', head: COMMIT };
const NEW = {
  ...SEEN,
  operationId: OPERATION,
  base: 'main',
  title: 'A page',
  description: '',
  draft: false,
};
const MERGE = {
  headCommit: COMMIT,
  base: 'main',
  via: 'merge',
  method: 'squash',
  commitTitle: 'A page (#7)',
  commitBody: '',
};
const NO_ENGINE = { code: 'ENGINE_UNAVAILABLE' };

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
  ['a new pull request', 'POST', ROUTE, NEW, { code: 'ENGINE_UNAVAILABLE' }],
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
  ['a merge', 'POST', `${ROUTE}/7/merge`, MERGE, { code: 'ENGINE_UNAVAILABLE' }],
  ['a push of a branch by its name', 'POST', `${NAMED}/push${QUERY}`, SEEN, NO_ENGINE],
  ['a pull of a branch by its name', 'POST', `${NAMED}/pull${QUERY}`, SEEN, NO_ENGINE],
  [
    'the form of a new pull request of a branch by its name',
    'GET',
    `${NAMED}/change-requests/new${QUERY}`,
    undefined,
    NO_ENGINE,
  ],
  [
    'a new pull request of a branch by its name',
    'POST',
    `${NAMED}/change-requests${QUERY}`,
    NEW,
    NO_ENGINE,
  ],
  [
    'the stage of a creation of a branch by its name',
    'GET',
    `${NAMED}/change-requests/new/${OPERATION}/stage${QUERY}`,
    undefined,
    { operationId: OPERATION, stage: 'unknown' },
  ],
  [
    'the text of a squash commit of a branch by its name',
    'GET',
    `${NAMED}/change-requests/7/squash-message${QUERY}`,
    undefined,
    { code: 'BRANCH_UPDATE_NOT_FOUND' },
  ],
  [
    'the end of a draft of a branch by its name',
    'POST',
    `${NAMED}/change-requests/7/ready${QUERY}`,
    undefined,
    NO_ENGINE,
  ],
  [
    'a merge of a branch by its name',
    'POST',
    `${NAMED}/change-requests/7/merge${QUERY}`,
    MERGE,
    NO_ENGINE,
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
