import {
  CloseOperationError,
  closeSpecificationOperation,
  DocumentError,
  fetchProjectRemote,
  previewPublicWorkspaceCloseOperation,
  previewPublicCloseOperation,
  pendingCloseOperation,
  resumeCloseOperation,
  inspectPublicCloseOperation,
  type PublicClosing,
} from '@nevo/specflow-engine';
import { describe, expect, it, vi } from 'vitest';

import { quotedPath } from './close/command-line';
import { createSpecsCommand } from './command';

// Opening the project and the Close are replaced: the options and the output are under test.
vi.mock('@nevo/specflow-engine', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@nevo/specflow-engine')>()),
  openSpecFlowEngine: vi.fn(() => Promise.resolve({})),
  withCheckoutQuiescence: vi.fn((engine: unknown) => engine),
  previewPublicWorkspaceCloseOperation: vi.fn(),
  previewPublicCloseOperation: vi.fn(),
  closeSpecificationOperation: vi.fn(),
  resumeCloseOperation: vi.fn(),
  inspectPublicCloseOperation: vi.fn(),
  pendingCloseOperation: vi.fn(),
  closePreviewCheckoutBlocker: vi.fn(() => Promise.resolve(undefined)),
  readProjectIntegrationBranch: vi.fn(() => Promise.resolve('main')),
  fetchProjectRemote: vi.fn(() => Promise.resolve({ remote: null })),
}));
vi.mock('@nevo/specflow-runtime', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@nevo/specflow-runtime')>()),
  sessionStoreCheckoutQuiescence: vi.fn(),
  localClosingPort: vi.fn(),
}));
vi.mock('../engine-at', () => ({
  engineAt: vi.fn(() => Promise.resolve({ context: { project: { homeRoot: '/project' } } })),
}));

const WORKSPACE = '00000000-0000-4000-8000-000000000002';

describe('specs workspace close --preview', () => {
  it('prints a document commit refusal with its cause instead of an internal error', async () => {
    vi.mocked(previewPublicWorkspaceCloseOperation).mockRejectedValue(
      new DocumentError('DOCUMENT_COMMITS_PENDING', 'Document commits are not finished.', {
        cause: 'commit-uncommitted',
      }),
    );
    const stdout: string[] = [];
    const stderr: string[] = [];
    const command = createSpecsCommand({
      cwd: '/project',
      stdout: (line) => stdout.push(line),
      stderr: (line) => stderr.push(line),
    });
    command.exitOverride();

    await expect(
      command.parseAsync(['workspace', 'close', WORKSPACE, '--preview', '--json'], {
        from: 'user',
      }),
    ).rejects.toThrow('Document commits are not finished.');
    expect(stderr[0]).toBe(
      'DOCUMENT_COMMITS_PENDING: Document commits are not finished. (commit-uncommitted)',
    );
    expect(JSON.parse(stdout[0]!)).toMatchObject({
      error: {
        code: 'DOCUMENT_COMMITS_PENDING',
        reason: 'documents-pending',
        details: { cause: 'commit-uncommitted' },
      },
    });
  });
});

const SPEC = '00000000-0000-4000-8000-000000000001';

function specsCommand() {
  const stdout: string[] = [];
  const stderr: string[] = [];
  const command = createSpecsCommand({
    cwd: '/project',
    stdout: (line) => stdout.push(line),
    stderr: (line) => stderr.push(line),
  });
  command.exitOverride();

  return { command, stdout, stderr };
}

describe('specs close --preview', () => {
  const discarded = {
    ref: `refs/nevo/discarded/${SPEC}/task/t-04/0f1e2d3c-4b5a-4968-8778-0002a1b2c3d4`,
    disposition: 'discard' as const,
    attemptId: '0f1e2d3c-4b5a-4968-8778-0002a1b2c3d4',
    subject: { kind: 'task' as const, specId: SPEC, taskId: 't-04' },
    step: 'implement',
    stepTitle: 'Implementation',
    attempt: 2,
    ended: 'interrupted' as const,
    at: '2026-12-15T11:40:00Z',
    sha: '9f3c2a1b7d4e5f60718293a4b5c6d7e8f9012345',
    base: '1a2b3c4d5e6f708192a3b4c5d6e7f80910111213',
    paths: ['src/auth/refresh.ts'],
    count: 3,
  };
  const plan = {
    operationId: '00000000-0000-4000-8000-000000000003',
    specId: SPEC,
    kind: 'specification-close' as const,
    location: 'active' as const,
    integrationRequired: false,
    sourceWorkspace: { workspaceId: WORKSPACE, kind: 'primary' as const },
    merge: { status: 'not-integrated' as const, reason: 'primary-checkout' as const },
    securedWork: [discarded],
  };

  it('fetches first, and goes on with the last fetched state when that fails', async () => {
    const at = '2026-12-26T08:00:00.000Z';
    vi.mocked(fetchProjectRemote).mockImplementationOnce(() => {
      expect(previewPublicCloseOperation).not.toHaveBeenCalled();

      return Promise.resolve({
        remote: { name: 'origin' },
        fetch: { at, failure: { kind: 'timeout', detail: '' } },
      });
    });
    vi.mocked(previewPublicCloseOperation)
      .mockReset()
      .mockResolvedValue(plan as never);
    const { command, stdout, stderr } = specsCommand();
    await command.parseAsync(['close', SPEC, '--preview', '--json'], { from: 'user' });

    expect(stdout).toHaveLength(1);
    expect(stderr).toEqual([`The fetch from origin failed. Using the state fetched ${at}.`]);

    vi.mocked(fetchProjectRemote).mockClear();
    await command.parseAsync(['close', SPEC, '--archive-only', '--preview'], { from: 'user' });
    expect(fetchProjectRemote).not.toHaveBeenCalled();
  });

  it('names the discarded work Close deletes, in the JSON plan and in the human note', async () => {
    vi.mocked(previewPublicCloseOperation).mockResolvedValue(plan as never);
    const json = specsCommand();
    await json.command.parseAsync(['close', SPEC, '--preview', '--json'], { from: 'user' });
    expect(JSON.parse(json.stdout[0]!)).toMatchObject({ securedWork: [{ sha: discarded.sha }] });

    const human = specsCommand();
    await human.command.parseAsync(['close', SPEC, '--preview'], { from: 'user' });
    expect(human.stderr).toContain(
      'Close deletes the discarded work of 1 agent attempt for good: t-04: implement#2 (3 files).',
    );
    expect(human.stderr).toContain(
      `Close it with: --secured-work ${discarded.ref}=${discarded.sha}`,
    );
  });

  it('names the set-aside work that blocks Close, never in what it deletes', async () => {
    const setAside = {
      ...discarded,
      ref: `refs/nevo/set-aside/${SPEC}/task/t-04/${discarded.attemptId}`,
      disposition: 'set-aside' as const,
    };
    const orphan = `refs/nevo/set-aside/${SPEC}/task/t-03/7c1d2e3f-4a5b-4c6d-8e7f-90a1b2c3d4e5`;
    vi.mocked(previewPublicCloseOperation).mockResolvedValue({
      ...plan,
      securedWork: [],
      setAsideWork: [
        { kind: 'set-aside', work: setAside },
        { kind: 'unreadable', ref: orphan },
      ],
    } as never);
    const human = specsCommand();
    await human.command.parseAsync(['close', SPEC, '--preview'], { from: 'user' });
    expect(human.stderr).toContain(
      'Blocked: set-aside work of 2 agent attempts. Close never deletes set-aside work: restore or drop it first.',
    );
    expect(human.stderr.join(' ')).toContain(`--task t-04 --attempt-id ${discarded.attemptId}`);
    expect(human.stderr.join(' ')).toContain(`git update-ref -d ${orphan}`);
    expect(human.stderr.join(' ')).not.toContain('Close deletes');
  });

  it('refuses the preview when the discarded work cannot be read', async () => {
    vi.mocked(previewPublicCloseOperation).mockRejectedValue(
      new CloseOperationError(
        'CLOSE_SECURED_WORK_UNREADABLE',
        "The agents' discarded work of this Specification cannot be read.",
      ),
    );
    const { command } = specsCommand();

    await expect(
      command.parseAsync(['close', SPEC, '--preview'], { from: 'user' }),
    ).rejects.toThrow('The discarded work of agents cannot be read.');
  });
});

describe('The decision about files in the Close commands', () => {
  const closed = { operationId: WORKSPACE, status: 'completed' };

  it('asks once with the exact commands, and passes the choice on', async () => {
    const files = {
      remove: { entries: [], count: 0 },
      copy: { entries: [], count: 0, destination: '.nevo/local/closed/sso' },
      ask: {
        entries: [{ path: 'notes.txt', kind: 'untracked' as const, files: 1, bytes: 12 }],
        count: 1,
        seen: 'a'.repeat(64),
      },
    };
    vi.mocked(closeSpecificationOperation).mockImplementation((_engine, request) =>
      request.files
        ? Promise.resolve(closed as never)
        : Promise.reject(
            new CloseOperationError('CLOSE_FILES_NEED_DECISION', 'Files.', {
              explained: true,
              worktree: files,
            }),
          ),
    );
    const asked = specsCommand();
    await expect(
      asked.command.parseAsync(
        ['close', SPEC, '--yes', '--secured-work', 'refs/a=1f', '--project-root', '/my app'],
        { from: 'user' },
      ),
    ).rejects.toThrow('Files.');
    expect(asked.stderr).toContain(
      `Keep the worktree: nevo-specflow specs close ${SPEC} --secured-work refs/a=1f --yes --project-root ${quotedPath('/my app')} --keep-worktree`,
    );

    const decided = specsCommand();
    await decided.command.parseAsync(['close', SPEC, '--yes', '--keep-worktree'], { from: 'user' });
    expect(vi.mocked(closeSpecificationOperation).mock.lastCall?.[1]).toMatchObject({
      files: { worktree: 'keep' },
    });
  });

  it('resumes a Close with every named file to delete', async () => {
    vi.mocked(resumeCloseOperation).mockResolvedValue(closed as never);
    const { command, stdout } = specsCommand();
    await command.parseAsync(
      [
        ...['close-resume', WORKSPACE, '--seen', 'a'.repeat(64)],
        ...['--delete-file', 'a.txt', '--delete-file', 'b.txt'],
      ],
      { from: 'user' },
    );
    expect(vi.mocked(resumeCloseOperation).mock.lastCall?.slice(1)).toMatchObject([
      WORKSPACE,
      { worktree: 'remove', delete: ['a.txt', 'b.txt'], seen: 'a'.repeat(64) },
      undefined,
    ]);
    expect(stdout).toEqual(['Close: completed', 'Operation ID: ' + WORKSPACE]);
  });
});

describe('specs close through a pull request', () => {
  const closing: PublicClosing = {
    operationId: WORKSPACE,
    specId: SPEC,
    step: 'waiting',
    isCancelling: false,
    startedAt: '2026-12-30T08:00:00Z',
    startedBy: 'somebody',
    changeRequest: { number: 81, url: 'https://host.example/shop/pull/81' },
    standing: { kind: 'ci-running', at: '2026-12-30T08:01:00Z' },
    workspaceId: WORKSPACE,
  };
  const operation = {
    operationId: WORKSPACE,
    specId: SPEC,
    kind: 'specification-close',
    status: 'in-progress',
    closing,
  } as const;
  const goesOn = `A running SpecFlow goes on with it. Without one: nevo-specflow specs close ${SPEC} --resume`;

  it('makes one pass, and says where it waits and what goes on with it', async () => {
    vi.mocked(closeSpecificationOperation).mockReset().mockResolvedValue(operation);
    const { command, stdout } = specsCommand();
    await command.parseAsync(['close', SPEC, '--yes'], { from: 'user' });
    expect(vi.mocked(closeSpecificationOperation).mock.lastCall?.[1]).toMatchObject({
      startedBy: 'trusted-local',
    });
    expect(stdout).toEqual([
      'Specification Close: waiting for its pull request',
      'Pull request #81: https://host.example/shop/pull/81',
      'Its CI has not finished.',
      goesOn,
      'Operation ID: ' + WORKSPACE,
    ]);
  });

  it('says what came of the open pull request of the branch', async () => {
    const branchRequest = { number: 80, url: 'https://host.example/shop/pull/80' };
    const linesOf = async (result: object) => {
      vi.mocked(closeSpecificationOperation).mockReset();
      vi.mocked(closeSpecificationOperation).mockResolvedValue({ ...operation, ...result });
      const { command, stdout } = specsCommand();
      await command.parseAsync(['close', SPEC, '--yes'], { from: 'user' });

      return stdout.filter((line) => line.includes('#80'));
    };

    const line = `Pull request of the branch #80: ${branchRequest.url}`;
    expect(await linesOf({ closing: { ...closing, branchRequest } })).toEqual([
      `${line} (closed after the archive is merged)`,
    ]);
    const left = { ...branchRequest, outcome: 'new-commits' };
    expect(await linesOf({ status: 'completed', closing: undefined, branchRequest: left })).toEqual(
      [`${line} (left open, it has new commits)`],
    );
    expect(
      await linesOf({
        status: 'cleanup-pending',
        cleanup: { reason: 'interrupted', worktree: 'nevo-1' },
        closing: { ...closing, branchRequest: left },
      }),
    ).toEqual([`${line} (left open, it has new commits)`]);
  });

  it('resumes the one of the Specification for the person who started it', async () => {
    vi.mocked(pendingCloseOperation).mockResolvedValueOnce(undefined);
    await expect(
      specsCommand().command.parseAsync(['close', SPEC, '--resume'], { from: 'user' }),
    ).rejects.toThrow('There is no unfinished Close of this Specification.');

    const recorded = {
      ...operation,
      integrationRequired: true,
      sourceWorkspace: { workspaceId: WORKSPACE, kind: 'linked' },
    } as const;
    vi.mocked(pendingCloseOperation).mockResolvedValue(recorded);
    vi.mocked(inspectPublicCloseOperation).mockResolvedValue(recorded);
    vi.mocked(resumeCloseOperation).mockResolvedValue({
      ...operation,
      status: 'main-pending',
      closing: {
        ...closing,
        step: 'local-branch',
        closedAt: '2026-12-30T08:10:00Z',
        standing: {
          kind: 'main-not-level',
          reason: 'dirty',
          paths: ['notes.txt'],
          count: 3,
          at: '2026-12-30T08:11:00Z',
        },
      },
    });
    const { command, stdout, stderr } = specsCommand();
    await command.parseAsync(['close', SPEC, '--resume', '--keep-worktree'], { from: 'user' });
    expect(vi.mocked(resumeCloseOperation).mock.lastCall?.slice(1)).toEqual([
      WORKSPACE,
      { worktree: 'keep' },
      'somebody',
    ]);
    expect(stdout).toEqual([
      'Closed. The local integration branch does not have the archive yet.',
      'Pull request #81: https://host.example/shop/pull/81',
      'The local integration branch cannot be brought up to date. (dirty)',
      '  notes.txt',
      '  and 2 more',
      goesOn,
      'Operation ID: ' + WORKSPACE,
    ]);
    expect(stderr).toEqual([
      'The choice about the files was not used: the worktree is not removed yet.',
    ]);
  });
});
