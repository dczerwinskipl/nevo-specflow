// Real Runtime + Git integration test for #317: importing artifacts, saving oversized feedback as
// an artifact, idempotent retry with the same operationId, and finishing steps for both a
// Specification and a Task.
import { randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readdir, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { DocumentContent, DocumentOperationResult } from '@nevo/specflow-contracts/documents';
import type { WorkflowActionProjection } from '@nevo/specflow-contracts/workflow';
import {
  bootstrapProjectHome,
  createSpecificationForTesting,
  createTask,
  openWorkflow,
  setTaskStatus,
} from '@nevo/specflow-engine/testing';
import type { FastifyInstance } from 'fastify';
import { afterEach, expect, it } from 'vitest';

import { authCookieNames } from '../../src/features/auth/authentication/http/cookies';
import { InMemoryAuthenticationStore } from '../../src/features/auth/authentication/store/in-memory-store';
import { createRuntimeApp } from '../../src/server/app';
import { passwordConfig } from '../auth/support/config';

const owner = { class: 'human', details: { actorId: 'local:test', trust: 'local' } } as const;
let root = '';
let app: FastifyInstance | undefined;

afterEach(async () => {
  await app?.close();
  await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 250 });
});

async function setupRuntime(gitEnabled: boolean) {
  root = await realpath(await mkdtemp(join(tmpdir(), 'specflow-finish-artifacts-')));
  execFileSync('git', ['init', '-qb', 'main'], { cwd: root });
  execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: root });
  execFileSync('git', ['config', 'user.name', 'Test'], { cwd: root });
  await mkdir(join(root, '.nevo'));
  await writeFile(join(root, '.gitignore'), '.nevo/local/\n');
  await writeFile(
    join(root, '.nevo/config.yaml'),
    `runtime: {}\ngit:\n  enabled: ${String(gitEnabled)}\n`,
  );
  execFileSync('git', ['add', '.'], { cwd: root });
  execFileSync('git', ['commit', '-qm', 'initial'], { cwd: root });
  if (gitEnabled) {
    execFileSync('git', ['checkout', '-q', '-b', 'feature/work'], { cwd: root });
    await mkdir(join(root, '.nevo', 'local'), { recursive: true });
    await writeFile(
      join(root, '.nevo', 'local', 'config.yaml'),
      'git:\n  commits:\n    auto:\n      documents: true\n',
    );
  }

  const engine = await bootstrapProjectHome(root);
  const { specId } = await createSpecificationForTesting(engine, {
    operationId: randomUUID(),
    title: 'Finish with artifacts',
    created: '2026-12-29',
    archetype: { id: 'feature', version: 1 },
    target: { kind: 'existing', workspaceId: engine.workspace.workspaceId },
  });
  const workflow = await openWorkflow(engine);
  await createTask(workflow, {
    specId,
    taskId: 't-1',
    title: 'Implement feature',
    type: 'implementation',
    actor: owner,
  });
  await setTaskStatus(workflow, {
    specId,
    taskId: 't-1',
    status: 'ready',
    actor: owner,
  });

  const store = new InMemoryAuthenticationStore();
  const session = store.createSession({
    userId: 'demo-user',
    authenticatedWith: { kind: 'password' },
  });
  const running = await createRuntimeApp(
    {
      ...passwordConfig(),
      authorization: { assignments: [{ userId: 'demo-user', role: 'developer', scope: {} }] },
    },
    { auth: { store }, specs: { engine } },
  );
  app = running;
  const headers = { cookie: `${authCookieNames(passwordConfig().server.port).session}=${session}` };
  const base = `/api/specs/${specId}`;

  return {
    specId,
    get: async <T>(path: string): Promise<T> => {
      const response = await running.inject({ method: 'GET', url: `${base}/${path}`, headers });
      expect(response.statusCode, response.body).toBe(200);

      return response.json<T>();
    },
    post: (path: string, payload: object) =>
      running.inject({ method: 'POST', url: `${base}/${path}`, headers, payload }),
    put: (path: string, payload: object) =>
      running.inject({ method: 'PUT', url: `${base}/${path}`, headers, payload }),
  };
}

it.each([false, true])(
  'imports artifacts, retries idempotently, saves oversized feedback, and finishes steps (git.enabled=%s)',
  async (gitEnabled) => {
    const { get, post } = await setupRuntime(gitEnabled);

    // 1. Specification: import an artifact, verify idempotent replay with same operationId
    const importOpId = randomUUID();
    const firstImport = await post('documents', {
      operationId: importOpId,
      documents: [{ path: 'review-notes.md', content: '# Review notes\n\nAll checks passed.\n' }],
    });
    expect(firstImport.statusCode, firstImport.body).toBe(200);
    const imported = firstImport.json<DocumentOperationResult>();
    expect(imported.documents[0]?.path).toBe('review-notes.md');
    if (gitEnabled) {
      expect(['pending', 'committed']).toContain(imported.commit.state);
      const flushBeforeReplay = await post('document-commits/flush', { waitMs: 5000 });
      expect(flushBeforeReplay.statusCode, flushBeforeReplay.body).toBe(200);
    } else {
      expect(imported.commit.state).toBe('not-applicable');
    }

    const commitsBeforeReplay = Number(
      execFileSync('git', ['rev-list', '--count', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim(),
    );
    const replayImport = await post('documents', {
      operationId: importOpId,
      documents: [{ path: 'review-notes.md', content: '# Review notes\n\nAll checks passed.\n' }],
    });
    expect(replayImport.statusCode, replayImport.body).toBe(200);
    expect(replayImport.json<DocumentOperationResult>().documents[0]?.id).toBe(
      imported.documents[0]?.id,
    );
    if (gitEnabled) {
      const flushAfterReplay = await post('document-commits/flush', { waitMs: 5000 });
      expect(flushAfterReplay.statusCode, flushAfterReplay.body).toBe(200);
      const commitsAfterReplay = Number(
        execFileSync('git', ['rev-list', '--count', 'HEAD'], {
          cwd: root,
          encoding: 'utf8',
        }).trim(),
      );
      expect(commitsAfterReplay).toBe(commitsBeforeReplay);
    }

    // 2. Specification: save oversized feedback as an artifact and finish the step
    const longFeedback = 'Detailed review feedback line.\n'.repeat(800);
    const fbOpId = randomUUID();
    const saveFeedback = await post('documents', {
      operationId: fbOpId,
      documents: [{ path: 'step-feedback.md', content: longFeedback }],
    });
    expect(saveFeedback.statusCode, saveFeedback.body).toBe(200);
    const savedFeedbackDoc = saveFeedback.json<DocumentOperationResult>().documents[0]!;

    const savedFeedbackRead = await get<DocumentContent>(`documents/${savedFeedbackDoc.id}`);
    expect(savedFeedbackRead.content).toBe(longFeedback);

    const startSpec = await post('workflow/start', {});
    expect(startSpec.statusCode, startSpec.body).toBe(200);

    const specBefore = await get<WorkflowActionProjection>('workflow/actions');
    const finishSpec = specBefore.actions.finish!;
    expect(finishSpec).toBeDefined();

    // Refused finish (unknown result) leaves the step active without losing anything
    const refusedFinish = await post('workflow/finish', {
      step: finishSpec.step,
      attempt: finishSpec.attempt,
      result: 'non-existent-result',
      feedback: 'Short summary.',
      artifacts: ['review-notes.md', 'step-feedback.md'],
    });
    expect(refusedFinish.statusCode).toBeGreaterThanOrEqual(400);

    const specStillActive = await get<WorkflowActionProjection>('workflow/actions');
    expect(specStillActive.actions.finish?.step).toBe(finishSpec.step);

    // Valid finish with imported + feedback artifacts succeeds
    const transition = finishSpec.transitions[0]!;
    const finishedSpec = await post('workflow/finish', {
      step: finishSpec.step,
      attempt: finishSpec.attempt,
      ...(transition.result !== undefined ? { result: transition.result } : {}),
      feedback: 'Full feedback saved in step-feedback.md.',
      artifacts: ['review-notes.md', 'step-feedback.md'],
    });
    expect(finishedSpec.statusCode, finishedSpec.body).toBe(200);

    // 3. Task: start step, import task artifact, and finish task step with it
    const startTask = await post('tasks/t-1/workflow/start', {});
    expect(startTask.statusCode, startTask.body).toBe(200);

    const taskImportOpId = randomUUID();
    const taskImport = await post('tasks/t-1/documents', {
      operationId: taskImportOpId,
      documents: [
        { path: 'verification.md', type: 'note', content: '# Verification\n\nVerified.\n' },
      ],
    });
    expect(taskImport.statusCode, taskImport.body).toBe(200);

    const taskActive = await get<WorkflowActionProjection>('tasks/t-1/workflow/actions');
    const taskFinish = taskActive.actions.finish!;
    const taskTransition = taskFinish.transitions[0]!;
    const finishedTask = await post('tasks/t-1/workflow/finish', {
      step: taskFinish.step,
      attempt: taskFinish.attempt,
      ...(taskTransition.result !== undefined ? { result: taskTransition.result } : {}),
      feedback: 'Attached verification.md.',
      artifacts: ['verification.md'],
    });
    expect(finishedTask.statusCode, finishedTask.body).toBe(200);

    // Verify saved artifact contents on disk and real Git commits when git.enabled=true
    const [specFolder] = await readdir(join(root, 'specs/active'));
    const specDir = join(root, 'specs/active', specFolder!);
    expect(await readFile(join(specDir, 'review-notes.md'), 'utf8')).toBe(
      '# Review notes\n\nAll checks passed.\n',
    );
    expect(await readFile(join(specDir, 'step-feedback.md'), 'utf8')).toBe(longFeedback);
    expect(await readFile(join(specDir, 'tasks/t-1/verification.md'), 'utf8')).toBe(
      '# Verification\n\nVerified.\n',
    );

    if (gitEnabled) {
      const flush = await post('document-commits/flush', { waitMs: 5000 });
      expect(flush.statusCode, flush.body).toBe(200);
      const opStatus = await get<{ commit: { state: string } }>(
        `document-operations/${importOpId}`,
      );
      expect(opStatus.commit.state).toBe('committed');
      const commits = execFileSync('git', ['log', '--oneline'], { cwd: root, encoding: 'utf8' })
        .trim()
        .split('\n');
      expect(commits.length).toBeGreaterThan(1);
      const committedFiles = execFileSync(
        'git',
        ['log', '--name-only', '--pretty=format:', '-n', '10'],
        { cwd: root, encoding: 'utf8' },
      );
      expect(committedFiles).toContain('review-notes.md');
      expect(committedFiles).toContain('step-feedback.md');
    }
  },
  60_000,
);
