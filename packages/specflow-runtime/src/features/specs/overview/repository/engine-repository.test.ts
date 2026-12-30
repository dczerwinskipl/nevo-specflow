import {
  readCanonicalSpecSources,
  type CanonicalSpecSource,
  type PublicClosing,
  type SpecFlowEngine,
} from '@nevo/specflow-engine';
import { expect, it, vi } from 'vitest';

import { createEngineSpecsOverviewRepository } from './engine-repository';

vi.mock('@nevo/specflow-engine', () => ({ readCanonicalSpecSources: vi.fn() }));

const closing: PublicClosing = {
  operationId: 'operation',
  specId: 'spec',
  step: 'waiting',
  isCancelling: false,
  startedAt: '2026-12-30T08:00:00Z',
  startedBy: 'owner',
  workspaceId: 'worktree',
};

it('has a Specification in the archive once its archive is in the integration branch', async () => {
  // The worktree has its files as active until it is removed.
  vi.mocked(readCanonicalSpecSources).mockResolvedValue([
    {
      status: 'available',
      specId: 'spec',
      sourceUpdatedAt: '2026-12-29T08:00:00Z',
      specification: { title: 'Checkout', location: 'active' },
    } as unknown as CanonicalSpecSource,
  ]);
  const repositoryWith = (closings: ReadonlyMap<string, PublicClosing> | undefined) =>
    createEngineSpecsOverviewRepository({} as SpecFlowEngine, undefined, () =>
      Promise.resolve(closings),
    );
  const read = async (now: PublicClosing) => {
    const repository = repositoryWith(new Map([['spec', now]]));

    return [(await repository.readCurrent()).items, (await repository.readArchive()).items];
  };

  expect(await read(closing)).toMatchObject([[{ id: 'spec', closing }], []]);
  const closed: PublicClosing = { ...closing, step: 'merge', closedAt: '2026-12-30T08:10:00Z' };
  expect(await read(closed)).toMatchObject([
    [],
    [{ id: 'spec', closing: closed, archivedAt: closed.closedAt }],
  ]);

  // The list stays, and says that a closing may be missing in it.
  const readable = await repositoryWith(new Map()).readCurrent();
  const unreadable = await repositoryWith(undefined).readCurrent();
  expect(readable).not.toHaveProperty('closingsUnreadable');
  expect(unreadable).toMatchObject({ items: [{ id: 'spec' }], closingsUnreadable: true });
  expect(unreadable.revision).not.toBe(readable.revision);
});
