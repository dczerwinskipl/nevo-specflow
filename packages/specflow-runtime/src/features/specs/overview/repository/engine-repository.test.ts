import {
  readCanonicalSpecSources,
  type CanonicalSpecSource,
  type ClosedSpecification,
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

it('names a Specification whose checkout cannot be read by what Git still knows, and keeps the others', async () => {
  const missing = (specId: string, rest: object) =>
    ({
      status: 'workspace_unavailable',
      specId,
      binding: 'explicit',
      ...rest,
    }) as unknown as CanonicalSpecSource;
  const branch = 'feature/checkout';
  vi.mocked(readCanonicalSpecSources).mockResolvedValueOnce([
    {
      status: 'available',
      specId: 'there',
      sourceUpdatedAt: '2026-12-29T08:00:00Z',
      specification: { title: 'Checkout', location: 'active' },
    } as unknown as CanonicalSpecSource,
    missing('committed', {
      committed: {
        branch,
        specification: { title: 'Payments', key: 'shop-2', location: 'active' },
      },
    }),
    missing('branch', { committed: { branch } }),
    missing('nothing', { status: 'manifest_missing' }),
    missing('replaced', { status: 'workspace_unusable', cause: 'mismatch' }),
    missing('invalid', { status: 'workspace_unusable', cause: 'invalid' }),
    missing('locked', { status: 'workspace_unusable', cause: 'unreadable' }),
    missing('archived', {
      committed: { branch, specification: { title: 'Cart', location: 'archive' } },
    }),
  ]);
  const execution = vi.fn(() => Promise.resolve(new Map()));
  const repository = createEngineSpecsOverviewRepository({} as SpecFlowEngine, execution);
  const isVisible = () => true;
  const { items } = await repository.readCurrent(isVisible);

  expect(readCanonicalSpecSources).toHaveBeenLastCalledWith({}, isVisible, { committed: true });
  expect(execution).toHaveBeenCalledWith(['there']);
  const worktree = { workflow: null, unreadable: { reason: 'worktree-missing' } };
  expect(items).toMatchObject([
    { id: 'there', title: 'Checkout' },
    { id: 'committed', title: 'Payments', key: 'shop-2', ...worktree },
    { id: 'branch', title: branch, ...worktree },
    { id: 'nothing', title: 'nothing', unreadable: { reason: 'manifest-missing' } },
    { id: 'replaced', unreadable: { reason: 'worktree-mismatch' } },
    { id: 'invalid', unreadable: { reason: 'manifest-invalid' } },
    { id: 'locked', unreadable: { reason: 'worktree-unreadable' } },
  ]);
  expect(items[1]).not.toHaveProperty('updatedAt');

  vi.mocked(readCanonicalSpecSources).mockResolvedValueOnce([
    missing('archived', {
      committed: { branch, specification: { title: 'Cart', location: 'archive' } },
    }),
  ]);
  expect((await repository.readArchive()).items).toMatchObject([
    { id: 'archived', title: 'Cart', unreadable: { reason: 'worktree-missing' } },
  ]);
});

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
  const repositoryWith = (
    closings: ReadonlyMap<string, PublicClosing> | undefined,
    closed: ReadonlyMap<string, ClosedSpecification> = new Map(),
  ) =>
    createEngineSpecsOverviewRepository({} as SpecFlowEngine, undefined, () =>
      Promise.resolve(closings && { closings, closed }),
    );
  const read = async (now: PublicClosing) => {
    const { specId, closedAt } = now;
    const repository = repositoryWith(
      new Map([[specId, now]]),
      new Map(closedAt === undefined ? [] : [[specId, { specId, closedAt }]]),
    );

    return [(await repository.readCurrent()).items, (await repository.readArchive()).items];
  };

  expect(await read(closing)).toMatchObject([[{ id: 'spec', closing }], []]);
  const closed: PublicClosing = { ...closing, step: 'merge', closedAt: '2026-12-30T08:10:00Z' };
  expect(await read(closed)).toMatchObject([
    [],
    [{ id: 'spec', closing: closed, archivedAt: closed.closedAt }],
  ]);

  // The time stays when the Close is over, and so does the pull request.
  const changeRequest = { number: 83, url: 'https://example.test/pull/83' };
  vi.mocked(readCanonicalSpecSources).mockResolvedValueOnce([
    {
      status: 'available',
      specId: 'spec',
      sourceUpdatedAt: '2026-12-30T08:10:00Z',
      specification: { title: 'Checkout', location: 'archive' },
    } as unknown as CanonicalSpecSource,
  ]);
  const over = repositoryWith(
    new Map(),
    new Map([['spec', { specId: 'spec', closedAt: '2026-12-30T08:10:00Z', changeRequest }]]),
  );
  expect((await over.readArchive()).items).toMatchObject([
    { id: 'spec', archivedAt: '2026-12-30T08:10:00Z', pullRequests: [changeRequest] },
  ]);

  // Opened again: active, and without the time and the pull request of its earlier Close.
  const [reopened] = (await over.readCurrent()).items;
  expect(reopened).toMatchObject({ id: 'spec' });
  expect(reopened).not.toHaveProperty('archivedAt');
  expect(reopened).not.toHaveProperty('pullRequests');

  // The list stays, and says that a closing may be missing in it.
  const readable = await repositoryWith(new Map()).readCurrent();
  const unreadable = await repositoryWith(undefined).readCurrent();
  expect(readable).not.toHaveProperty('closingsUnreadable');
  expect(unreadable).toMatchObject({ items: [{ id: 'spec' }], closingsUnreadable: true });
  expect(unreadable.revision).not.toBe(readable.revision);
});

it('names the pull request of an archived Specification only when this clone closed it through one', async () => {
  const archived = (specId: string, status: 'available' | 'workspace_unavailable') => {
    const specification = { title: specId, location: 'archive' };

    return {
      status,
      specId,
      ...(status === 'available' ? { specification } : { committed: { specification } }),
    } as unknown as CanonicalSpecSource;
  };

  vi.mocked(readCanonicalSpecSources).mockResolvedValueOnce([
    archived('through-a-request', 'available'),
    archived('its-worktree-is-gone', 'workspace_unavailable'),
    archived('host-without-an-api', 'available'),
    archived('nothing-known', 'available'),
  ]);
  const closedAt = '2026-12-30T08:10:00Z';
  const changeRequest = { number: 83, url: 'https://example.test/pull/83' };
  const closed = new Map<string, ClosedSpecification>(
    [
      { specId: 'through-a-request', closedAt, changeRequest },
      { specId: 'its-worktree-is-gone', closedAt, changeRequest },
      { specId: 'host-without-an-api', closedAt },
    ].map((one) => [one.specId, one]),
  );
  const { items } = await createEngineSpecsOverviewRepository({} as SpecFlowEngine, undefined, () =>
    Promise.resolve({ closings: new Map(), closed }),
  ).readArchive();

  expect(items.map(({ id, pullRequests }) => [id, pullRequests])).toEqual([
    ['through-a-request', [changeRequest]],
    ['its-worktree-is-gone', [changeRequest]],
    ['host-without-an-api', undefined],
    ['nothing-known', undefined],
  ]);
});
