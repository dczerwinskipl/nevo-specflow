import {
  BranchRemoteError,
  NewChangeRequestError,
  publishChangeRequestBranch,
  pushBranch,
  type BranchPushResult,
  type SpecFlowEngine,
} from '@nevo/specflow-engine';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { HostingReads } from './reads';
import { createEngineChangeRequestSource } from './source';

const { expire } = vi.hoisted(() => ({ expire: vi.fn() }));

vi.mock('@nevo/specflow-engine', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@nevo/specflow-engine')>()),
  publishChangeRequestBranch: vi.fn(),
  pushBranch: vi.fn(),
}));
vi.mock('./reads', () => ({
  createHostingReads: () => ({ expire }) as Partial<HostingReads>,
}));

const seen = { specId: 'spec', branch: 'feature/a', head: 'a'.repeat(40), merged: [] };
const source = createEngineChangeRequestSource({} as SpecFlowEngine);

afterEach(() => {
  vi.resetAllMocks();
});

describe.each([
  ['a push', pushBranch, () => source.push(seen)],
  [
    'the push for a new change request',
    publishChangeRequestBranch,
    () => source.publish({ ...seen, base: 'main', push: 'commits' }),
  ],
] as const)('%s', (_name, engine, push) => {
  const answers = (pushed: boolean) =>
    vi.mocked(engine).mockResolvedValue({ pushed } as BranchPushResult);

  it.each([
    [true, 1],
    [false, 0],
  ])('that sent commits (%s) makes what the host said old', async (pushed, times) => {
    answers(pushed);

    expect(await push()).toEqual({ pushed });
    expect(expire).toHaveBeenCalledTimes(times);
  });

  it.each([
    ['may have arrived', new BranchRemoteError('PUSH_FAILED', 'No answer.'), 1],
    ['ended in another error', new Error('Git stopped.'), 1],
    ['was refused', new BranchRemoteError('PUSH_REFUSED', 'The hook failed.'), 0],
    ['was not started', new NewChangeRequestError('CHANGE_REQUEST_STALE', 'Changed.'), 0],
  ])('that %s is still that error', async (_outcome, error, times) => {
    vi.mocked(engine).mockRejectedValue(error);

    await expect(push()).rejects.toBe(error);
    expect(expire).toHaveBeenCalledTimes(times);
  });

  it('is done also when the answers cannot be expired', async () => {
    expire.mockImplementation(() => {
      throw new Error('broken');
    });
    answers(true);

    expect(await push()).toEqual({ pushed: true });
  });
});

it('tells when the push for a new change request starts', async () => {
  vi.mocked(publishChangeRequestBranch).mockImplementation((_engine, _publication, onPush) => {
    onPush?.();

    return Promise.resolve({ pushed: true });
  });
  const onPush = vi.fn();

  await source.publish({ ...seen, base: 'main', push: 'commits' }, onPush);
  expect(onPush).toHaveBeenCalledOnce();
});
