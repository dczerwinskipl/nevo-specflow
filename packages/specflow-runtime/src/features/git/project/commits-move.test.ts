import { CommitsMovePreviewSchema, CommitsMoveResultSchema } from '@nevo/specflow-contracts/specs';
import {
  moveCommitsToBranch,
  resumeCommitsMove,
  type CommitsMoveObstacle,
  type CommitsMovePreview,
  type SpecFlowEngine,
} from '@nevo/specflow-engine';
import { Value } from 'typebox/value';
import { beforeEach, expect, it, vi } from 'vitest';

import { FOREIGN, gitAppFor } from '../hosting/app.test-support';
import type { ChangeRequestSource } from '../hosting/source';
import type { RemoteReads } from '../remote/reads';
import type { CheckoutGitSource } from '../source';
import type { ProjectRepositoryReads } from './reads';

vi.mock('@nevo/specflow-engine', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@nevo/specflow-engine')>()),
  moveCommitsToBranch: vi.fn(),
  resumeCommitsMove: vi.fn(() => Promise.resolve(undefined)),
}));

const URL = '/api/repository/integration-branch/commits-move';
const INTEGRATE = ['project-git.integrate', 'repository.view'];
const [HEAD, TARGET] = ['a'.repeat(40), 'b'.repeat(40)];
const preview: CommitsMovePreview = {
  branch: 'main',
  head: HEAD,
  target: { ref: 'origin/main', head: TARGET },
  ahead: 1,
  behind: 0,
  commits: [
    {
      sha: HEAD,
      shortSha: HEAD.slice(0, 7),
      subject: 'docs: a page',
      author: { name: 'Ann', email: 'ann@example.com' },
      authoredAt: '2026-12-31T12:00:00.000Z',
      parents: [TARGET],
      merge: false,
      specflow: { task: { taskId: 'task-1', specId: FOREIGN }, resolvers: [] },
    },
  ],
  name: 'docs/a-page',
};
const request = { branch: 'main', head: HEAD, target: TARGET, name: 'docs/a-page' };
const engine = { context: { project: { projectId: 'project-1' } } } as SpecFlowEngine;

const appFor = (granted: readonly string[], shown = preview) =>
  gitAppFor(granted, {
    engine,
    source: {} as CheckoutGitSource,
    remote: {} as RemoteReads,
    changeRequests: {} as ChangeRequestSource,
    project: { commitsMove: () => Promise.resolve(shown) } as ProjectRepositoryReads,
  });

beforeEach(() => vi.mocked(moveCommitsToBranch).mockReset());

it('shows what would move, without what the caller may not view', async () => {
  const answer = await appFor(INTEGRATE).inject(URL);
  expect(answer.statusCode, answer.body).toBe(200);
  expect(answer.headers['cache-control']).toBe('no-store');
  expect(Value.Check(CommitsMovePreviewSchema, answer.json())).toBe(true);
  expect(answer.body).not.toContain(FOREIGN);
  expect(answer.json()).toMatchObject({ ahead: 1, name: 'docs/a-page', commits: [{ sha: HEAD }] });
});

it('moves what the caller saw', async () => {
  const moved = {
    moved: true,
    branch: 'main',
    name: request.name,
    from: HEAD,
    to: TARGET,
  } as const;
  vi.mocked(moveCommitsToBranch).mockResolvedValue(moved);
  const answer = await appFor(INTEGRATE).inject({ method: 'POST', url: URL, payload: request });

  expect(answer.statusCode, answer.body).toBe(200);
  expect(answer.json()).toEqual(moved);
  expect(moveCommitsToBranch).toHaveBeenCalledWith(engine, request);
});

const paths = Array.from({ length: 60 }, (_, index) => `file-${index}.txt`);

it.each<[CommitsMoveObstacle, object?]>([
  [{ reason: 'busy' }],
  [{ reason: 'git-lock', file: 'index.lock' }],
  [{ reason: 'no-configuration-there' }],
  [{ reason: 'name-taken', where: 'remote' }],
  [{ reason: 'checkout-unavailable', cause: 'locked' }],
  [{ reason: 'active-specifications', count: 2 }],
  [{ reason: 'archived-specifications', count: 1 }],
  [{ reason: 'ignored-file-in-the-way', paths: ['local.env'], count: 1 }],
  [
    { reason: 'dirty', paths },
    { reason: 'dirty', paths: paths.slice(0, 50), count: 60 },
  ],
])('names what is in the way: %o', async (obstacle, shown = obstacle) => {
  vi.mocked(moveCommitsToBranch).mockResolvedValue({ moved: false, obstacle });
  const app = appFor(INTEGRATE, { ...preview, obstacle });
  const result = await app.inject({ method: 'POST', url: URL, payload: request });
  const read = (await app.inject(URL)).json<object>();

  expect(result.json()).toEqual({ moved: false, obstacle: shown });
  expect(Value.Check(CommitsMoveResultSchema, result.json())).toBe(true);
  expect(read).toMatchObject({ obstacle: shown });
  expect(Value.Check(CommitsMovePreviewSchema, read)).toBe(true);
});

it('needs both rights, commits in full and an Engine', async () => {
  const post = { method: 'POST', url: URL, payload: request } as const;
  for (const granted of [['repository.view', 'repository.fetch'], ['project-git.integrate']]) {
    const lacking = appFor(granted);
    expect((await lacking.inject(URL)).statusCode).toBe(403);
    expect((await lacking.inject(post)).statusCode).toBe(403);
  }

  const app = appFor(INTEGRATE);
  const short = await app.inject({ ...post, payload: { ...request, head: HEAD.slice(0, 7) } });
  expect(short.statusCode).toBe(400);
  expect(moveCommitsToBranch).not.toHaveBeenCalled();
  expect((await gitAppFor(INTEGRATE, {}).inject(post)).statusCode).toBe(503);
});

it('finishes an interrupted move once the server listens', async () => {
  const app = appFor(INTEGRATE);
  try {
    await app.ready();
    expect(resumeCommitsMove).not.toHaveBeenCalled();
    await app.listen({ host: '127.0.0.1', port: 0 });
    expect(resumeCommitsMove).toHaveBeenCalledWith(engine);
  } finally {
    await app.close();
  }
});
