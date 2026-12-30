import {
  BranchRemoteError,
  BranchUpdateError,
  continueBranchUpdate,
  fetchProjectRemote,
  pullIntegrationBranch,
  pushBranch,
  readBranchRemoteState,
  readBranchUpdateStatus,
  readContinueReadiness,
  readProjectIntegrationBranch,
  updateBranch,
} from '@nevo/specflow-engine';
import { describe, expect, it, vi } from 'vitest';

import { ReportedFailure } from '../exit-code';
import { createBranchCommand } from './branch';

// The Engine operations are replaced: the command's options and refusal output are under test.
vi.mock('@nevo/specflow-engine', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@nevo/specflow-engine')>()),
  continueBranchUpdate: vi.fn(),
  fetchProjectRemote: vi.fn(),
  pullIntegrationBranch: vi.fn(),
  pushBranch: vi.fn(),
  readBranchRemoteState: vi.fn(),
  readBranchUpdateStatus: vi.fn(),
  readContinueReadiness: vi.fn(),
  readProjectIntegrationBranch: vi.fn(),
  updateBranch: vi.fn(),
}));
vi.mock('../engine-at', () => ({ engineAt: vi.fn(() => Promise.resolve({})) }));

const SPEC = '00000000-0000-4000-8000-000000000001';
const OPERATION = '00000000-0000-4000-8000-000000000002';
/** What the checkout holds as the command reads it, and what Continue is told was reviewed. */
const READINESS = {
  reviewFingerprint: 'r'.repeat(64),
  conflicts: [
    { path: 'src/a.ts', present: true, content: 'a'.repeat(64) },
    { path: 'gone.ts', present: false },
  ],
  included: [{ path: 'b.txt', change: 'untracked', present: true, content: 'b'.repeat(64) }],
} as unknown as Awaited<ReturnType<typeof readContinueReadiness>>;
const REVIEWED = [
  { path: 'src/a.ts', shown: 'a'.repeat(64) },
  { path: 'gone.ts', shown: 'absent' },
  { path: 'b.txt', shown: 'b'.repeat(64) },
];

function command() {
  const stdout: string[] = [];
  const stderr: string[] = [];
  const branch = createBranchCommand({
    cwd: '/project',
    stdout: (line) => stdout.push(line),
    stderr: (line) => stderr.push(line),
  });
  branch.exitOverride();

  return { branch, stdout, stderr };
}

describe('specs branch', () => {
  it('prints a failed fetch with the time of the last good one, and exits non-zero', async () => {
    vi.mocked(fetchProjectRemote).mockResolvedValue({
      remote: { name: 'origin', host: 'example.org' },
      fetch: {
        at: '2026-12-26T12:00:00.000Z',
        failure: { kind: 'auth', detail: 'fatal: no\nhint' },
      },
    });
    const { branch, stdout } = command();
    const failure = await branch
      .parseAsync(['fetch'], { from: 'user' })
      .catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(ReportedFailure);
    expect(stdout).toEqual([
      'Remote: origin (example.org), fetched 2026-12-26T12:00:00.000Z',
      'The last fetch failed (auth):',
      '  fatal: no',
      '  hint',
    ]);
  });

  it('says that a push only moves the branch when the remote has its commits', async () => {
    vi.mocked(readBranchUpdateStatus).mockResolvedValue({
      kind: 'preview',
      preview: { branch: 'feature/a', checkout: 'linked', blockers: [], consequences: [] },
    } as unknown as Awaited<ReturnType<typeof readBranchUpdateStatus>>);
    vi.mocked(readBranchRemoteState).mockResolvedValue({
      remote: { name: 'origin' },
      branch: {
        name: 'feature/a',
        head: 'a'.repeat(40),
        state: 'to-push',
        outgoing: { code: 0, records: 0 },
        incoming: { total: 0 },
      },
      blockers: [],
    });
    const { branch, stdout } = command();
    await branch.parseAsync(['status', SPEC], { from: 'user' });

    expect(stdout.at(-1)).toBe(
      'feature/a: origin has its commits on another branch, a push moves this one',
    );
  });

  it('pushes the branch and commit the checkout has now, and prints what the hook said', async () => {
    const head = 'a'.repeat(40);
    vi.mocked(readBranchRemoteState).mockResolvedValue({
      remote: { name: 'origin' },
      branch: { name: 'feature/a', head },
    } as unknown as Awaited<ReturnType<typeof readBranchRemoteState>>);
    vi.mocked(pushBranch).mockRejectedValue(
      new BranchRemoteError('PUSH_REFUSED', 'The hook failed.', {
        refusedBy: 'pre-push-hook',
        detail: '2 tests failed\nsee above',
      }),
    );
    const { branch, stderr } = command();
    const failure = await branch
      .parseAsync(['push', SPEC, '--publish'], { from: 'user' })
      .catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(ReportedFailure);
    expect(vi.mocked(pushBranch).mock.lastCall![1]).toEqual({
      specId: SPEC,
      branch: 'feature/a',
      head,
      publish: true,
    });
    expect(stderr).toEqual(['PUSH_REFUSED: The hook failed.', '  2 tests failed', '  see above']);
  });

  it('pulls the integration branch without a Specification, and says why it did not move', async () => {
    vi.mocked(readProjectIntegrationBranch).mockResolvedValue('main');
    vi.mocked(pullIntegrationBranch).mockResolvedValue({
      branch: 'main',
      result: { moved: false, reason: 'own-commits' },
      state: { remote: { name: 'origin' } },
    });
    const { branch, stdout } = command();
    await branch.parseAsync(['pull', '--integration'], { from: 'user' });

    expect(vi.mocked(pullIntegrationBranch).mock.lastCall![1]).toEqual({ branch: 'main' });
    expect(stdout).toEqual(['main: has commits that are not on the remote.']);

    vi.mocked(pullIntegrationBranch).mockResolvedValue({
      branch: 'main',
      result: { moved: false, reason: 'ignored-file-in-the-way', paths: ['local.env'], count: 3 },
      state: { remote: { name: 'origin' } },
    });
    await branch.parseAsync(['pull', '--integration'], { from: 'user' });
    expect(stdout.at(-1)).toBe(
      'main: a pull would overwrite these files. Move or rename them.\n  local.env\n  and 2 more',
    );
  });

  it('updates against the current preview, with the start point and its confirmations', async () => {
    vi.mocked(readBranchUpdateStatus).mockResolvedValue({
      kind: 'preview',
      preview: { fingerprint: 'f'.repeat(64) },
    } as Awaited<ReturnType<typeof readBranchUpdateStatus>>);
    vi.mocked(updateBranch).mockResolvedValue({ kind: 'up-to-date' });
    const { branch, stdout } = command();
    await branch.parseAsync(
      ['update', SPEC, '--start-point', '--confirm-integrated', 'a'.repeat(40), '--confirm'],
      { from: 'user' },
    );

    expect(vi.mocked(updateBranch).mock.calls[0]![1]).toMatchObject({
      specId: SPEC,
      base: 'start-point',
      previewFingerprint: 'f'.repeat(64),
      confirmConsequences: true,
      confirmStartPointIntegrated: 'a'.repeat(40),
    });
    expect(vi.mocked(updateBranch).mock.calls[0]![3]).toEqual({ flushDocumentCommits: true });
    expect(stdout).toEqual(['Up to date: nothing to merge.']);

    await branch.parseAsync(['update', SPEC, '--upstream'], { from: 'user' });
    expect(vi.mocked(readBranchUpdateStatus).mock.lastCall![2]).toBe('upstream');
    expect(vi.mocked(updateBranch).mock.lastCall![1]).toMatchObject({
      base: 'git',
      from: 'upstream',
    });
  });

  it('continues with the repeated --include paths and prints a refusal with its reason', async () => {
    vi.mocked(readContinueReadiness).mockResolvedValue(READINESS);
    vi.mocked(continueBranchUpdate).mockRejectedValue(
      new BranchUpdateError('BRANCH_UPDATE_CONTINUE_BLOCKED', 'Markers remain in 1 file.', {
        reason: 'markers-remaining',
        paths: ['src/a.ts'],
      }),
    );
    const { branch, stdout, stderr } = command();
    const failure = await branch
      .parseAsync(
        [
          'continue',
          SPEC,
          '--operation-id',
          OPERATION,
          '--include',
          'a.txt',
          '--include',
          'b.txt',
          '--confirm',
          '--json',
        ],
        { from: 'user' },
      )
      .catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(ReportedFailure);
    expect(vi.mocked(continueBranchUpdate).mock.calls[0]![1]).toEqual({
      specId: SPEC,
      operationId: OPERATION,
      include: ['a.txt', 'b.txt'],
      acceptedAsIs: [],
      reviewFingerprint: 'r'.repeat(64),
      reviewed: REVIEWED,
    });
    expect(stderr).toEqual([
      'BRANCH_UPDATE_CONTINUE_BLOCKED: Markers remain in 1 file. (markers-remaining)',
      '  src/a.ts',
    ]);
    expect(JSON.parse(stdout[0]!)).toMatchObject({
      error: { code: 'BRANCH_UPDATE_CONTINUE_BLOCKED', details: { reason: 'markers-remaining' } },
    });
  });

  it('continues with the repeated --accept conflicts and prints a choice refusal', async () => {
    vi.mocked(readContinueReadiness).mockResolvedValue(READINESS);
    vi.mocked(continueBranchUpdate).mockRejectedValue(
      new BranchUpdateError(
        'BRANCH_UPDATE_CONTINUE_BLOCKED',
        '1 conflicts have no markers to show them resolved.',
        { reason: 'choice-required', paths: ['r.txt'] },
      ),
    );
    const { branch, stderr } = command();
    const failure = await branch
      .parseAsync(
        [
          'continue',
          SPEC,
          '--operation-id',
          OPERATION,
          '--accept',
          'bin.dat',
          '--accept',
          'dm.txt',
          '--confirm',
        ],
        { from: 'user' },
      )
      .catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(ReportedFailure);
    const id = { specId: SPEC, operationId: OPERATION };
    expect(vi.mocked(readContinueReadiness).mock.lastCall![1]).toEqual({
      ...id,
      include: [],
      acceptedAsIs: ['bin.dat', 'dm.txt'],
    });
    expect(vi.mocked(continueBranchUpdate).mock.lastCall![1]).toEqual({
      ...id,
      include: [],
      acceptedAsIs: ['bin.dat', 'dm.txt'],
      reviewFingerprint: 'r'.repeat(64),
      reviewed: REVIEWED,
    });
    expect(stderr).toEqual([
      'BRANCH_UPDATE_CONTINUE_BLOCKED: 1 conflicts have no markers to show them resolved. (choice-required)',
      '  r.txt',
    ]);
  });

  it('refuses continue without a fingerprint or --confirm before opening the Engine', async () => {
    const { branch, stderr } = command();
    const failure = await branch
      .parseAsync(['continue', SPEC], { from: 'user' })
      .catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(ReportedFailure);
    expect(stderr[0]).toMatch(/^BRANCH_UPDATE_INVALID: /u);
  });
});
