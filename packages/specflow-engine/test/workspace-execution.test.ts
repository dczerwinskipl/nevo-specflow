import { randomUUID } from 'node:crypto';
import { writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import {
  bootstrapProjectHome,
  openSpecFlowEngine,
  createSpecificationForTesting,
  reserveCloseOperation,
  admitWorkspaceExecution,
  markWorkspaceExecutionDispatched,
  markWorkspaceExecutionUnknown,
  abandonWorkspaceExecutionAdmission,
  settleWorkspaceExecution,
  inspectWorkspaceExecution,
  listUnsettledWorkspaceExecutions,
  createTask,
  installProjectDefinitions,
  openWorkflow,
  type WorkspaceExecutionIntent,
} from '../src/testing';
import { createGitTestProject, git, commitStaged } from './support/git-project';
import {
  spawnVitestWorker,
  awaitProcessMarker,
  readProcessCheckpoint,
  terminateCheckpointPid,
  reapVitestWorker,
} from './support/process-worker';

const roots: string[] = [];
afterEach(async () => {
  for (const root of roots.splice(0)) {
    await rm(root, { recursive: true, force: true, maxRetries: 6, retryDelay: 200 });
  }
});
async function fixture() {
  const root = await createGitTestProject(
    'specflow-execution-',
    'runtime: {}\ngit:\n  enabled: true\n',
  );
  roots.push(root);
  const branch = git(root, 'symbolic-ref', '--short', 'HEAD');
  await writeFile(
    join(root, '.nevo/config.yaml'),
    'runtime: {}\ngit:\n  enabled: true\n  integrationTargetBranch: ' + branch + '\n',
  );
  git(root, 'add', '.nevo/config.yaml');
  commitStaged(root, 'pin target');
  const engine = await bootstrapProjectHome(root);
  const intent: WorkspaceExecutionIntent = {
    operationId: randomUUID(),
    ownerId: randomUUID(),
    binding: 'a'.repeat(64),
  };
  const create = (title: string) => ({
    operationId: randomUUID(),
    title,
    created: '2026-10-26',
    archetype: { id: 'minimal', version: 1 },
    target: { kind: 'existing' as const, workspaceId: engine.workspace.workspaceId },
  });

  return { root, engine, intent, create };
}

it('keeps claims across restart and lost acknowledgements, preserving exact identity and settlement', async () => {
  const { root, engine, intent } = await fixture();
  const admitted = await admitWorkspaceExecution(engine, intent);
  const reopened = await openSpecFlowEngine({ cwd: root });
  expect(await admitWorkspaceExecution(reopened, intent)).toEqual(admitted);
  await expect(
    admitWorkspaceExecution(reopened, { ...intent, binding: 'b'.repeat(64) }),
  ).rejects.toMatchObject({ code: 'EXECUTION_CONFLICT' });
  await markWorkspaceExecutionDispatched(reopened, intent);
  await expect(markWorkspaceExecutionDispatched(reopened, intent)).rejects.toMatchObject({
    code: 'EXECUTION_RECOVERY_REQUIRED',
  });
  await markWorkspaceExecutionUnknown(reopened, intent);
  const recovered = await openSpecFlowEngine({ cwd: root });
  expect((await inspectWorkspaceExecution(recovered, intent.operationId))?.phase).toBe('unknown');
  await expect(abandonWorkspaceExecutionAdmission(reopened, intent)).rejects.toMatchObject({
    code: 'EXECUTION_RECOVERY_REQUIRED',
  });
  const other = { ...intent, operationId: randomUUID() };
  await expect(admitWorkspaceExecution(reopened, other)).rejects.toMatchObject({
    code: 'RESOURCE_CONFLICT',
  });
  const receipt = {
    invocationId: intent.operationId,
    process: 'stopped' as const,
    outcome: 'completed' as const,
  };
  const settled = await settleWorkspaceExecution(reopened, intent, receipt);
  expect(await settleWorkspaceExecution(reopened, intent, receipt)).toEqual(settled);
  await expect(
    settleWorkspaceExecution(reopened, intent, { ...receipt, outcome: 'failed' }),
  ).rejects.toMatchObject({ code: 'EXECUTION_CONFLICT' });
  expect((await admitWorkspaceExecution(reopened, other)).phase).toBe('admitted');
  await abandonWorkspaceExecutionAdmission(reopened, other);
});
it('keeps project diagnostics available after workspace verification fails without permitting mutation', async () => {
  const { engine, intent } = await fixture();
  const admitted = await admitWorkspaceExecution(engine, intent);
  const unavailable = {
    ...engine,
    readRegistry: () => Promise.reject(new Error('Old workspace unavailable.')),
  };
  expect(await inspectWorkspaceExecution(unavailable, intent.operationId)).toEqual(admitted);
  expect((await listUnsettledWorkspaceExecutions(unavailable, { limit: 1 })).items).toEqual([
    admitted,
  ]);
  await expect(markWorkspaceExecutionDispatched(unavailable, intent)).rejects.toThrow(
    'Old workspace unavailable.',
  );
  await abandonWorkspaceExecutionAdmission(engine, intent);
});
it('admits no agent in the middle of a Git operation, but a claim that only settles', async () => {
  const { root, engine, intent } = await fixture();
  const head = join(root, '.git/CHERRY_PICK_HEAD');
  await writeFile(head, git(root, 'rev-parse', 'HEAD') + '\n');
  // A Turn that names a branch update is no exception to an operation SpecFlow did not start.
  for (const refused of [intent, { ...intent, branchUpdateOperationId: randomUUID() }]) {
    await expect(admitWorkspaceExecution(engine, refused)).rejects.toMatchObject({
      code: 'EXECUTION_GIT_OPERATION_IN_PROGRESS',
      operation: { kind: 'cherry-pick', startedBy: 'git' },
    });
  }

  expect(await inspectWorkspaceExecution(engine, intent.operationId)).toBeUndefined();

  await admitWorkspaceExecution(engine, intent, {}, { startsNoAgent: true });
  await abandonWorkspaceExecutionAdmission(engine, intent);
  await rm(head);
  const next = { ...intent, operationId: randomUUID() };
  expect((await admitWorkspaceExecution(engine, next)).phase).toBe('admitted');
  await abandonWorkspaceExecutionAdmission(engine, next);
});
it('admits only one concurrent external writer under the existing Project Home lock', async () => {
  const { engine, intent } = await fixture();
  const second = { ...intent, operationId: randomUUID() };
  const results = await Promise.allSettled([
    admitWorkspaceExecution(engine, intent),
    admitWorkspaceExecution(engine, second),
  ]);
  expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
  expect(results.filter((result) => result.status === 'rejected')).toHaveLength(1);
  for (const result of results) {
    if (result.status === 'fulfilled') {
      await abandonWorkspaceExecutionAdmission(engine, result.value.intent);
    }
  }
});
it('blocks new Create and Close reservations while a native CLI owns the project', async () => {
  const { engine, intent, create } = await fixture();
  const spec = await createSpecificationForTesting(engine, create('Before agent'));
  await admitWorkspaceExecution(engine, intent);
  await expect(
    createSpecificationForTesting(engine, create('Conflicting create')),
  ).rejects.toBeDefined();
  await expect(
    reserveCloseOperation(engine, {
      kind: 'specification-close',
      specId: spec.specId,
      operationId: randomUUID(),
    }),
  ).rejects.toMatchObject({ code: 'CLOSE_CONFLICT' });
  await abandonWorkspaceExecutionAdmission(engine, intent);
});
// B1: the refusal names the real holder (the agent Session's Turn), not a Create or Close.
it('refuses a Task change while an agent Turn holds the Specification checkout, its Session in the details', async () => {
  const { engine, intent } = await fixture();
  await installProjectDefinitions(engine);
  const spec = await createSpecificationForTesting(engine, {
    operationId: randomUUID(),
    title: 'Agent claim',
    created: '2026-11-16',
    archetype: { id: 'feature', version: 1 },
    target: { kind: 'existing', workspaceId: engine.workspace.workspaceId },
  });
  await admitWorkspaceExecution(engine, intent);
  const refused = createTask(await openWorkflow(engine), {
    specId: spec.specId,
    taskId: 'docs',
    title: 'Document it',
    type: 'implementation',
    actor: { class: 'human', details: { actorId: 'local:owner', trust: 'local' } },
  });
  // The kernel admission refuses before the commit admission (F05), the Session in its details.
  await expect(refused).rejects.toMatchObject({
    code: 'WORKFLOW_SPECIFICATION_BUSY',
    busy: { cause: 'agent-turn', sessionId: intent.ownerId },
  });
  await expect(refused).rejects.toThrow(
    'An agent Session Turn holds the write claim of this checkout',
  );

  // With Git on, the owning Turn's write passes both the kernel and the commit admission (D11).
  await markWorkspaceExecutionDispatched(engine, intent);
  const own = await openWorkflow(engine, { ownedExecution: { operationId: intent.operationId } });
  await expect(
    createTask(own, {
      specId: spec.specId,
      taskId: 'docs',
      title: 'Document it',
      type: 'implementation',
      actor: { class: 'human', details: { actorId: 'local:owner', trust: 'local' } },
    }),
  ).resolves.toMatchObject({ task: { taskId: 'docs' } });
  await settleWorkspaceExecution(engine, intent, {
    invocationId: intent.operationId,
    process: 'stopped',
    outcome: 'completed',
  });
}, 240_000);
it('does not admit an external writer while an interrupted Create retains resources', async () => {
  const { engine, intent, create } = await fixture();
  await expect(
    createSpecificationForTesting(engine, create('Interrupted create'), {
      afterEffect: (effect) =>
        effect === 'reservation' ? Promise.reject(new Error('cut')) : Promise.resolve(),
    }),
  ).rejects.toThrow('cut');
  await expect(admitWorkspaceExecution(engine, intent)).rejects.toMatchObject({
    code: 'RESOURCE_CONFLICT',
  });
});
it('does not admit an external writer while a Close reservation retains resources', async () => {
  const { engine, intent, create } = await fixture();
  const spec = await createSpecificationForTesting(engine, create('Close before agent'));
  await reserveCloseOperation(engine, {
    kind: 'specification-close',
    operationId: randomUUID(),
    specId: spec.specId,
  });
  await expect(admitWorkspaceExecution(engine, intent)).rejects.toMatchObject({
    code: 'RESOURCE_CONFLICT',
  });
});
it.each(['admitted', 'dispatched', 'settled'])(
  'retains exact journal evidence after SIGKILL at %s',
  async (stage) => {
    const { root, intent } = await fixture();
    const marker = join(root, 'execution.checkpoint');
    const worker = spawnVitestWorker(
      'test/fixtures/workspace-execution-worker.test.ts',
      {
        NEVO_EXECUTION_WORKER: '1',
        NEVO_EXECUTION_ROOT: root,
        NEVO_EXECUTION_INTENT: JSON.stringify(intent),
        NEVO_EXECUTION_STAGE: stage,
        NEVO_EXECUTION_MARKER: marker,
      },
      120000,
    );
    try {
      await awaitProcessMarker(marker, worker);
      const checkpoint = await readProcessCheckpoint(marker, stage, intent.operationId);
      await terminateCheckpointPid(checkpoint.pid, worker);
      const reopened = await openSpecFlowEngine({ cwd: root });
      expect((await inspectWorkspaceExecution(reopened, intent.operationId))?.phase).toBe(stage);
      const other = { ...intent, operationId: randomUUID() };
      if (stage === 'settled') {
        expect((await admitWorkspaceExecution(reopened, other)).phase).toBe('admitted');
        await abandonWorkspaceExecutionAdmission(reopened, other);
      } else {
        await expect(admitWorkspaceExecution(reopened, other)).rejects.toMatchObject({
          code: 'RESOURCE_CONFLICT',
        });
        if (stage === 'dispatched') {
          await expect(abandonWorkspaceExecutionAdmission(reopened, intent)).rejects.toMatchObject({
            code: 'EXECUTION_RECOVERY_REQUIRED',
          });
        }
      }
    } finally {
      await reapVitestWorker(worker);
    }
  },
  120000,
);
it('fails closed on altered footprint or settlement identity rather than ignoring a journal', async () => {
  const { engine, intent } = await fixture();
  const record = await admitWorkspaceExecution(engine, intent);
  await writeFile(
    join(
      engine.context.project.stateRoot,
      'engine',
      'operations',
      'external-execution',
      intent.operationId + '.json',
    ),
    JSON.stringify({ ...record, resources: ['checkout:wrong'] }),
  );
  await expect(
    admitWorkspaceExecution(engine, { ...intent, operationId: randomUUID() }),
  ).rejects.toMatchObject({ code: 'EXECUTION_CORRUPT' });
});

it('claims a Specification worktree for an agent: that checkout is exclusive, other checkouts stay free', async () => {
  const { engine, intent, create } = await fixture();
  const linked = await createSpecificationForTesting(engine, {
    ...create('Agent in worktree'),
    target: { kind: 'new-worktree', baseRef: 'HEAD' },
  });
  expect(linked.workspaceId).not.toBe(engine.workspace.workspaceId);
  // A workspace resolved before a rebind is never claimed for the Specification.
  await expect(
    admitWorkspaceExecution(engine, intent, {
      workspaceId: engine.workspace.workspaceId,
      specId: linked.specId,
    }),
  ).rejects.toMatchObject({ code: 'EXECUTION_CONFLICT' });
  const target = { workspaceId: linked.workspaceId, specId: linked.specId };

  const admitted = await admitWorkspaceExecution(engine, intent, target);
  expect(admitted.workspace).toMatchObject({
    workspaceId: linked.workspaceId,
    root: linked.workspaceRoot,
  });
  expect(admitted.resources).toEqual([`checkout:${linked.workspaceId}`]);
  // The claim is not the default checkout's: the same identity cannot move there.
  await expect(admitWorkspaceExecution(engine, intent)).rejects.toMatchObject({
    code: 'EXECUTION_CONFLICT',
  });
  await expect(markWorkspaceExecutionDispatched(engine, intent)).rejects.toMatchObject({
    code: 'EXECUTION_CONFLICT',
  });
  // The worktree is exclusive: a second agent there and a Close of its Specification are refused.
  await expect(
    admitWorkspaceExecution(engine, { ...intent, operationId: randomUUID() }, target),
  ).rejects.toMatchObject({ code: 'RESOURCE_CONFLICT' });
  await expect(
    reserveCloseOperation(engine, {
      kind: 'specification-close',
      specId: linked.specId,
      operationId: randomUUID(),
    }),
  ).rejects.toMatchObject({ code: 'CLOSE_CONFLICT' });
  // Another checkout is not: an agent in the default checkout and a Create there are admitted, up to
  // the project's limit of agents at once.
  const beside = { ...intent, operationId: randomUUID() };
  await expect(
    admitWorkspaceExecution(engine, beside, {}, { maxConcurrent: 1 }),
  ).rejects.toMatchObject({ code: 'EXECUTION_LIMIT' });
  expect(
    (await admitWorkspaceExecution(engine, beside, {}, { maxConcurrent: 2 })).resources,
  ).toEqual([`checkout:${engine.workspace.workspaceId}`]);
  await abandonWorkspaceExecutionAdmission(engine, beside);
  await expect(
    createSpecificationForTesting(engine, create('Create beside the agent')),
  ).resolves.toMatchObject({ workspaceId: engine.workspace.workspaceId });

  await markWorkspaceExecutionDispatched(engine, intent, target);
  const settled = await settleWorkspaceExecution(
    engine,
    intent,
    { invocationId: intent.operationId, process: 'stopped', outcome: 'completed' },
    target,
  );
  expect(settled.phase).toBe('settled');

  // Released: the default checkout is claimed as before; an unknown workspace never is.
  const standalone = { ...intent, operationId: randomUUID() };
  expect((await admitWorkspaceExecution(engine, standalone)).workspace.workspaceId).toBe(
    engine.workspace.workspaceId,
  );
  await abandonWorkspaceExecutionAdmission(engine, standalone);
  await expect(
    admitWorkspaceExecution(
      engine,
      { ...intent, operationId: randomUUID() },
      { workspaceId: randomUUID() },
    ),
  ).rejects.toMatchObject({ code: 'EXECUTION_CONFLICT' });
}, 240000);
