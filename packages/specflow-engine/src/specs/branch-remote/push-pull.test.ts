import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { SpecFlowEngine } from '../../application';
import { withProjectControlLock } from '../../project/control-lock';
import { openVersionControl, type VersionControl } from '../../version-control';
import type { RemotePushResult } from '../../version-control/remote/port';
import {
  aheadBehind,
  attachedBranch,
  resolveBranchUpdateTarget,
  resolveCommit,
  type BranchUpdateTarget,
} from '../branch-update';
import {
  assertCheckoutNotHeld,
  assertSharedResourcesAvailable,
  SharedResourceError,
} from '../coordination/resources';
import { pushBlockers } from './blockers';
import { fetchProjectRemote, projectRemote } from './fetch';
import { pullBranch, refMoveFailure } from './pull';
import { pushBranch } from './push';
import { readTargetRemoteState, type BranchRemoteState } from './state';

vi.mock('../../version-control', () => ({ openVersionControl: vi.fn() }));
vi.mock('../../project/control-lock', () => ({ withProjectControlLock: vi.fn() }));
vi.mock('../../git/process', () => ({
  executeGit: () => Promise.resolve({ exitCode: 0, stdout: 'refs/heads/feature/a', stderr: '' }),
}));
vi.mock('./fetch', () => ({ fetchProjectRemote: vi.fn(), projectRemote: vi.fn() }));
vi.mock('./state', () => ({ readTargetRemoteState: vi.fn() }));
vi.mock('../coordination/resources', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../coordination/resources')>()),
  assertCheckoutNotHeld: vi.fn(),
  assertSharedResourcesAvailable: vi.fn(),
}));
vi.mock('../branch-update', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../branch-update')>()),
  aheadBehind: vi.fn(),
  attachedBranch: vi.fn(),
  resolveBranchUpdateTarget: vi.fn(),
  resolveCommit: vi.fn(),
}));

const engine = { context: { project: { homeRoot: '/home' } } } as SpecFlowEngine;
const head = 'a'.repeat(40);
const older = 'b'.repeat(40);
const remote = { name: 'origin' };
const state = { remote } as BranchRemoteState;
const request = { specId: 'spec', branch: 'feature/a', head };
const elsewhere = vi.fn<() => Promise<boolean>>();
const gitPush = vi.fn<() => Promise<RemotePushResult>>();
const network: string[] = [];
let locked = false;
/** The remote's branch as each fetch leaves it. */
let published: (string | undefined)[];

function targetWith(overrides: Partial<BranchUpdateTarget> = {}): BranchUpdateTarget {
  return {
    root: '/root',
    workspace: { workspaceId: 'w' },
    occupants: [{ specId: 'spec', directory: 'specs/active/a' }],
    policy: { integrationTargetBranch: 'main', commits: { protectedBranches: ['release/*'] } },
    integration: { branch: 'main', source: 'configured' },
    ...overrides,
  } as unknown as BranchUpdateTarget;
}

beforeEach(() => {
  network.length = 0;
  published = [older, older];
  let current: string | undefined;
  const online = (what: string) => {
    network.push(locked ? `${what} under the lock` : what);
  };

  vi.mocked(withProjectControlLock).mockImplementation(async (_context, action) => {
    locked = true;
    try {
      return await action();
    } finally {
      locked = false;
    }
  });
  vi.mocked(fetchProjectRemote).mockImplementation(() => {
    online('fetch');
    current = published.shift();

    return Promise.resolve({ remote, fetch: { at: 'now' } });
  });
  gitPush.mockReset().mockImplementation(() => {
    online('push');

    return Promise.resolve({ kind: 'pushed' });
  });
  vi.mocked(openVersionControl).mockReturnValue({
    remote: { push: gitPush, pushesElsewhere: elsewhere },
  } as unknown as VersionControl);
  elsewhere.mockResolvedValue(false);
  vi.mocked(projectRemote).mockResolvedValue(remote);
  vi.mocked(readTargetRemoteState).mockResolvedValue(state);
  vi.mocked(resolveBranchUpdateTarget).mockResolvedValue(targetWith());
  vi.mocked(attachedBranch).mockResolvedValue('feature/a');
  vi.mocked(resolveCommit).mockImplementation((_root, ref) =>
    Promise.resolve(ref === 'HEAD' ? head : current),
  );
  vi.mocked(aheadBehind).mockImplementation((_root, left, right) =>
    Promise.resolve({ ahead: left === right ? 0 : 1, behind: 0 }),
  );
  vi.mocked(assertCheckoutNotHeld).mockResolvedValue();
});

afterEach(() => vi.clearAllMocks());

describe('pushBranch', () => {
  it('fetches, pushes the pinned commit and fetches again, never under the control lock', async () => {
    expect(await pushBranch(engine, request)).toEqual({ pushed: true, commit: head, state });
    expect(network).toEqual(['fetch', 'push', 'fetch']);
    expect(gitPush).toHaveBeenCalledWith('/root', remote, { commit: head, branch: 'feature/a' });
    expect(vi.mocked(fetchProjectRemote).mock.calls).toEqual([
      [engine, { fresh: true }],
      [engine, { fresh: true }],
    ]);
  });

  it('reports a push that arrived, whatever fails after it', async () => {
    const online = vi.mocked(fetchProjectRemote).getMockImplementation()!;
    vi.mocked(fetchProjectRemote)
      .mockImplementationOnce(online)
      .mockRejectedValueOnce(new Error('disk full'));
    vi.mocked(readTargetRemoteState).mockRejectedValue(new Error('unreadable'));

    expect(await pushBranch(engine, request)).toEqual({
      pushed: true,
      commit: head,
      state: { remote, blockers: [] },
    });
  });

  it('asks the remote what a push that ran out of time did', async () => {
    const late = { kind: 'failed', failure: { kind: 'timeout', detail: '' } } as const;
    gitPush.mockResolvedValue(late);
    published = [older, head];
    expect(await pushBranch(engine, request)).toMatchObject({ pushed: true });

    published = [older, older];
    await expect(pushBranch(engine, request)).rejects.toMatchObject({
      code: 'PUSH_FAILED',
      message: 'The push to origin failed.',
    });
  });

  it('sends nothing when it cannot fetch, or while another push of the branch runs', async () => {
    const failure = { kind: 'unreachable', detail: '' } as const;
    vi.mocked(fetchProjectRemote).mockResolvedValueOnce({ remote, fetch: { failure } });
    await expect(pushBranch(engine, request)).rejects.toMatchObject({
      code: 'PUSH_FAILED',
      details: { failure },
    });
    expect(gitPush).not.toHaveBeenCalled();

    const [first, second] = await Promise.allSettled([
      pushBranch(engine, request),
      pushBranch(engine, request),
    ]);
    expect(first.status).toBe('fulfilled');
    expect(second).toMatchObject({ status: 'rejected', reason: { code: 'PUSH_BUSY' } });
    expect(gitPush).toHaveBeenCalledTimes(1);
  });

  it('uses no network while something blocks the push', async () => {
    vi.mocked(attachedBranch).mockResolvedValue('main');

    await expect(pushBranch(engine, request)).rejects.toMatchObject({
      code: 'PUSH_BLOCKED',
      details: { blockers: [{ kind: 'on-integration-branch' }] },
    });

    vi.mocked(attachedBranch).mockResolvedValue('feature/a');
    elsewhere.mockResolvedValue(true);
    await expect(pushBranch(engine, request)).rejects.toMatchObject({
      code: 'PUSH_BLOCKED',
      details: { blockers: [{ kind: 'push-target-differs' }] },
    });
    expect(network).toEqual([]);
  });
});

describe('pullBranch', () => {
  const held = () => new SharedResourceError('RESOURCE_CONFLICT', 'held');
  const reasonOf = async (seen = head) =>
    (await pullBranch(engine, { ...request, head: seen })).result;

  it('says why the branch cannot be pulled before it asks for the commit the caller saw', async () => {
    vi.mocked(fetchProjectRemote).mockResolvedValueOnce({ remote: null });
    expect(await reasonOf('')).toEqual({ moved: false, reason: 'not-on-remote' });

    vi.mocked(attachedBranch).mockResolvedValueOnce(undefined);
    expect(await reasonOf('')).toEqual({ moved: false, reason: 'no-local-branch' });

    await expect(reasonOf('')).rejects.toMatchObject({ code: 'PULL_STALE' });
  });

  it('leaves the integration branch and a held checkout alone', async () => {
    vi.mocked(attachedBranch).mockResolvedValueOnce('main');
    const { result } = await pullBranch(engine, { ...request, branch: 'main' });
    expect(result).toEqual({ moved: false, reason: 'on-integration-branch' });

    vi.mocked(resolveCommit).mockResolvedValue(head);
    vi.mocked(aheadBehind).mockResolvedValue({ ahead: 0, behind: 1 });
    vi.mocked(assertSharedResourcesAvailable).mockRejectedValue(held());
    expect(await reasonOf()).toEqual({ moved: false, reason: 'busy' });
  });
});

describe('refMoveFailure', () => {
  const ref =
    "fatal: update_ref failed for ref 'refs/heads/main': cannot lock ref 'refs/heads/main':";
  const lock = `${ref} Unable to create 'C:/r/.git/refs/heads/main.lock': File exists.`;

  it.each([
    ['a held lock', `${lock}\n\nAnother git process`, `Another Git process holds main. ${lock}`],
    ['a moved branch', `${ref} is at 1 but expected 2\n`, 'main has changed. Pull again.'],
    ['anything else', 'fatal: disk full\n', 'Git could not move main. fatal: disk full'],
  ])('%s', (_name, stderr, message) => {
    expect(refMoveFailure('main', stderr)).toBe(message);
  });
});

describe('pushBlockers', () => {
  const held = (holder: ConstructorParameters<typeof SharedResourceError>[2]) =>
    new SharedResourceError('RESOURCE_CONFLICT', 'held', holder);
  const missing = { missing: { kind: 'integration-target-missing' } };
  const pinned = { branch: 'feature/b', source: 'pinned' };

  it.each<[string, string | undefined, object, Error | undefined, string[]]>([
    ['an ordinary branch', 'feature/a', {}, undefined, []],
    ['a detached HEAD', undefined, {}, undefined, ['branch-detached']],
    ['the integration branch', 'main', {}, undefined, ['on-integration-branch']],
    [
      "the project's integration branch, when the Specification merges into another one",
      'main',
      { integration: pinned },
      undefined,
      ['on-integration-branch'],
    ],
    [
      'an unknown integration branch',
      'feature/a',
      { integration: missing },
      undefined,
      ['integration-target-missing'],
    ],
    ['a protected branch', 'release/1', {}, undefined, ['branch-protected']],
    [
      'an agent Turn',
      'feature/a',
      {},
      held({ kind: 'external', operationId: 'o', ownerId: 's', phase: 'dispatched' }),
      ['agent-turn'],
    ],
    [
      'a Close or a branch update',
      'feature/a',
      {},
      held({ kind: 'close', operationId: 'o' }),
      ['operation-in-progress'],
    ],
  ])('%s', async (_name, branch, overrides, claim, kinds) => {
    if (claim !== undefined) {
      vi.mocked(assertCheckoutNotHeld).mockRejectedValue(claim);
    }

    const blockers = await pushBlockers(engine, targetWith(overrides), remote, branch);

    expect(blockers.map((entry) => entry.kind)).toEqual(kinds);
  });
});
