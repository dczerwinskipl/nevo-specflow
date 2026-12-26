import {
  CloseOperationError,
  DocumentError,
  previewPublicWorkspaceCloseOperation,
  previewPublicCloseOperation,
} from '@nevo/specflow-engine';
import { describe, expect, it, vi } from 'vitest';

import { createSpecsCommand } from './command';

// Opening the project and planning the Close are replaced: the preview's refusal output is under test.
vi.mock('@nevo/specflow-engine', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@nevo/specflow-engine')>()),
  openSpecFlowEngine: vi.fn(() => Promise.resolve({})),
  withCheckoutQuiescence: vi.fn((engine: unknown) => engine),
  previewPublicWorkspaceCloseOperation: vi.fn(),
  previewPublicCloseOperation: vi.fn(),
  closePreviewCheckoutBlocker: vi.fn(() => Promise.resolve(undefined)),
}));
vi.mock('@nevo/specflow-runtime', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@nevo/specflow-runtime')>()),
  sessionStoreCheckoutQuiescence: vi.fn(),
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
      error: { code: 'DOCUMENT_COMMITS_PENDING', details: { cause: 'commit-uncommitted' } },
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
    ).rejects.toThrow("The agents' discarded work of this Specification cannot be read.");
  });
});
