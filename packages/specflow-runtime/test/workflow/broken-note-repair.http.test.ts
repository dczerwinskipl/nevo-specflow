// A note file breaks and is repaired on disk while one Runtime runs: the real Engine and its files
// behind the real Runtime routes. Every read follows the file, with no restart and no reset.
import { randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { AgentNoteListResponse } from '@nevo/specflow-contracts/notes';
import type { SpecificationWorkspaceResponse } from '@nevo/specflow-contracts/specs/workspace';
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

/** A Specification with no open Task, and one Runtime of its project. */
async function runningSpecification() {
  root = await realpath(await mkdtemp(join(tmpdir(), 'specflow-broken-note-')));
  execFileSync('git', ['init', '-q'], { cwd: root });
  await mkdir(join(root, '.nevo'));
  await writeFile(join(root, '.gitignore'), '.nevo/local/\n');
  await writeFile(join(root, '.nevo/config.yaml'), 'runtime: {}\ngit:\n  enabled: false\n');
  const engine = await bootstrapProjectHome(root);
  const { specId } = await createSpecificationForTesting(engine, {
    operationId: randomUUID(),
    title: 'Broken note',
    created: '2026-12-24',
    archetype: { id: 'feature', version: 1 },
    target: { kind: 'existing', workspaceId: engine.workspace.workspaceId },
  });
  const workflow = await openWorkflow(engine);
  await createTask(workflow, {
    ...{ specId, taskId: 'api', title: 'API', type: 'implementation' },
    actor: owner,
  });
  await setTaskStatus(workflow, {
    ...{ specId, taskId: 'api', status: 'cancelled', reason: 'Not needed.' },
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
  const get = async <T>(path: string): Promise<T> => {
    const response = await running.inject({ method: 'GET', url: `${base}/${path}`, headers });
    expect(response.statusCode, response.body).toBe(200);

    return response.json<T>();
  };

  const post = (path: string, payload: object) =>
    running.inject({ method: 'POST', url: `${base}/${path}`, headers, payload });

  return { get, post };
}

it('follows a note file that breaks and is repaired on disk, without a restart', async () => {
  const { get, post } = await runningSpecification();
  const actions = () => get<WorkflowActionProjection>('workflow/actions');
  // The owner takes the Specification to its last step.
  for (;;) {
    const { start } = (await actions()).actions;
    const started = await post('workflow/start', {
      expectedWorkflowRevision: start?.expectedWorkflowRevision,
    });
    expect(started.statusCode, started.body).toBe(200);
    const { finish } = (await actions()).actions;
    const [exit] = finish!.transitions;
    if (exit!.target.kind === 'terminal') {
      break;
    }

    const finished = await post('workflow/finish', {
      step: finish!.step,
      attempt: finish!.attempt,
      ...(exit!.result !== undefined ? { result: exit!.result } : {}),
      // The breakdown finishes with the Tasks it produced: none more.
      ...(finish!.step === 'breakdown' ? { tasks: [] } : {}),
    });
    expect(finished.statusCode, finished.body).toBe(200);
  }

  const added = await post('notes', {
    requestId: randomUUID(),
    ...{ kind: 'issue', title: 'Empty export', body: 'An empty list exports a header.' },
  });
  expect(added.statusCode, added.body).toBe(200);
  const { noteId } = added.json<{ noteId: string }>();
  const rejected = await post(`notes/${noteId}/reject`, {
    requestId: randomUUID(),
    reason: 'Not worth it.',
  });
  expect(rejected.statusCode, rejected.body).toBe(200);

  /** All that a screen of the Specification reads about its notes. */
  const seen = async () => {
    const [list, workspace, projection] = await Promise.all([
      get<AgentNoteListResponse>('notes'),
      get<SpecificationWorkspaceResponse>('workspace'),
      actions(),
    ]);
    const { tasks } = workspace.sections;

    return {
      notes: list.notes,
      unreadable: list.unreadable ?? [],
      needsYou:
        tasks.state === 'available'
          ? tasks.data.attention.filter((item) => item.code?.startsWith('notes-'))
          : undefined,
      finish: projection.actions.finish?.transitions[0]?.unavailable,
    };
  };

  const accept = () => post('workflow/finish', { step: 'acceptance', attempt: 1 });

  const before = await seen();
  expect(before).toMatchObject({ unreadable: [], needsYou: [], finish: undefined });
  expect(before.notes).toMatchObject([{ note: { id: noteId }, state: { status: 'rejected' } }]);
  expect(before.notes[0]!.events).toHaveLength(1);

  const path = execFileSync('git', ['ls-files', '-o', `*${noteId}.yaml`], { cwd: root })
    .toString()
    .trim();
  const file = join(root, path);
  const text = await readFile(file, 'utf8');
  // Twice: what the first repair left behind would show the second time.
  for (const broken of ['title: [', '']) {
    await writeFile(file, broken);
    expect(await seen()).toMatchObject({
      notes: [],
      unreadable: [{ noteId, path }],
      needsYou: [{ code: 'notes-unreadable', noteFiles: [{ noteId, path }] }],
      finish: 'notes-unreadable',
    });
    expect((await accept()).json()).toMatchObject({ code: 'WORKFLOW_STATE_CORRUPT' });

    await writeFile(file, text);
    expect(await seen()).toEqual(before);
  }

  const accepted = await accept();
  expect(accepted.statusCode, accepted.body).toBe(200);
  expect((await actions()).position).toMatchObject({ kind: 'terminal', outcome: 'completed' });
}, 180_000);
