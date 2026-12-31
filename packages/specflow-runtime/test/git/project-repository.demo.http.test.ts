import {
  CommitsMovePreviewSchema,
  ProjectChangeRequestsSchema,
  ProjectRepositorySchema,
  type CommitsMovePreview,
  type ProjectChangeRequests,
  type ProjectRepository,
} from '@nevo/specflow-contracts/specs';
import { Value } from 'typebox/value';
import { expect, it } from 'vitest';

import { createRuntimeApp } from '../../src/server/app';
import { passwordConfig } from '../auth/support/config';

it('shows every state of the Repository in the demo', async () => {
  const base = passwordConfig();
  const app = await createRuntimeApp(
    {
      ...base,
      authentication: { ...base.authentication, mode: 'none', localUserId: 'demo-user' },
      authorization: { assignments: [{ userId: 'demo-user', role: 'admin', scope: {} }] },
    },
    { dataMode: 'demo' },
  );
  try {
    const repository = (await app.inject('/api/repository')).json<ProjectRepository>();
    expect(Value.Errors(ProjectRepositorySchema, repository)).toEqual([]);
    const hosted = (
      await app.inject('/api/repository/change-requests')
    ).json<ProjectChangeRequests>();
    expect(Value.Errors(ProjectChangeRequestsSchema, hosted)).toEqual([]);
    if (hosted.status !== 'available') {
      throw new Error(hosted.reason);
    }

    const { entries, total } = repository.branches;
    expect(total).toBeGreaterThan(100);
    expect(new Set(entries.map(({ name }) => name)).size).toBe(total);
    const facts = entries.flatMap(({ nameRefused, notOnRemote = {}, upstream, ...entry }) => [
      ...(nameRefused ? ['name refused'] : []),
      ...(upstream?.gone ? ['gone'] : []),
      ...Object.keys(notOnRemote),
      ...Object.keys(entry.worktree ?? {}),
      ...(entry.worktree ? [entry.worktree.kind, `managed: ${entry.worktree.managed}`] : []),
      ...entry.specifications.map(({ record }) => record?.location),
    ]);
    expect(facts).toEqual(
      expect.arrayContaining([
        ...['name refused', 'gone', 'count', 'partial', 'unknown', 'home', 'linked'],
        ...['managed: true', 'managed: false', 'missing', 'rebasing', 'active', 'archive'],
      ]),
    );
    expect(repository).toMatchObject({
      integration: { branch: 'develop', comparison: { ahead: 2, commits: [{}, {}] } },
      detached: [{ worktree: { name: 'spike' } }],
      can: { fetch: true },
    });

    const move = (
      await app.inject('/api/repository/integration-branch/commits-move')
    ).json<CommitsMovePreview>();
    expect(Value.Errors(CommitsMovePreviewSchema, move)).toEqual([]);
    expect(move).toMatchObject({
      head: repository.integration?.head,
      target: repository.integration?.remote,
      ahead: 2,
      activeAgain: 1,
      commits: repository.integration?.comparison?.commits.map(({ sha }) => ({ sha })),
    });
    expect(entries.map(({ name }) => name)).not.toContain(move.name);

    // The host speaks of the same branches at the same commits.
    const { merges, changeRequests, integration } = hosted;
    const heads = new Map(entries.map(({ name, head }) => [name, head]));
    expect(merges.branches).toHaveLength(total - 1);
    expect(merges.branches.every(({ name, head }) => heads.get(name) === head)).toBe(true);
    expect(new Set(merges.branches.map(({ state }) => state)).size).toBe(3);
    expect(integration).toMatchObject({ headCommit: repository.integration?.remote?.head });
    expect(new Set(changeRequests.map(({ merge }) => merge)).size).toBe(4);
    expect(changeRequests.some(({ fork, localBranch }) => fork && localBranch)).toBe(false);
    expect(changeRequests.map(({ number }) => number)).toEqual([90, 89, 88, 87, 86, 84, 82, 81]);
  } finally {
    await app.close();
  }
});
