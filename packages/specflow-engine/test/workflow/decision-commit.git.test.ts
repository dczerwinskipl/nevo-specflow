// Integration (real project, real Git): the commit of what a Session's Turn changed through SpecFlow
// while it carried out an owner's decision (ADR 0042), with automatic commits off. Only that Turn's own
// entries, once, also after a stop between the commit and its record; shared or edited files refuse it.
import { randomUUID } from 'node:crypto';

import { expect, it } from 'vitest';

import { ManualCommitInterrupted } from '../../src/specs/manual-commit';
import {
  admitWorkspaceExecution,
  commitDecisionTurn,
  createTask,
  markWorkspaceExecutionDispatched,
  openWorkflow,
  settleWorkspaceExecution,
  type AgentActor,
  type WorkspaceExecutionIntent,
} from '../../src/testing';
import {
  autoCommitDocuments,
  dirty,
  engine,
  filesOf,
  newSpecification,
  owner,
  put,
  root,
  subjectOf,
  useAttemptProject,
  type Spec,
} from '../support/agent-attempt-project';
import { git } from '../support/git-project';

useAttemptProject('specflow-decision-commit-');

const newTask = (spec: Spec, taskId: string) => ({
  specId: spec.specId,
  taskId,
  title: taskId,
  type: 'implementation',
});

/** A Turn of a Session that drafts the Task `taskId`, not ended yet. */
async function drafting(spec: Spec, taskId: string) {
  const invocationId = randomUUID();
  const sessionId = `session-${invocationId}`;
  const actor: AgentActor = { class: 'agent', details: { provider: 'claude', sessionId } };
  const intent: WorkspaceExecutionIntent = {
    operationId: invocationId,
    ownerId: sessionId,
    binding: 'b'.repeat(64),
  };
  const target = { workspaceId: engine.workspace.workspaceId, specId: spec.specId };
  await admitWorkspaceExecution(engine, intent, target);
  await markWorkspaceExecutionDispatched(engine, intent, target);
  await createTask(await openWorkflow(engine, { ownedExecution: { operationId: invocationId } }), {
    ...newTask(spec, taskId),
    actor,
    agentSession: { sessionId },
    document: '# Export\n',
  });

  return {
    commit: {
      operationId: randomUUID(),
      specId: spec.specId,
      note: { id: randomUUID(), title: 'The export has no Task' },
      decisionId: randomUUID(),
      invocationId,
    },
    end: () =>
      settleWorkspaceExecution(
        engine,
        intent,
        { invocationId, process: 'stopped', outcome: 'completed' },
        target,
      ),
  };
}

it('commits the Task the Turn drafted, and nothing else, once', async () => {
  await autoCommitDocuments(false);
  const spec = await newSpecification('Decision committed');
  const turn = await drafting(spec, 'export');
  await put('src/export.ts', 'export const done = false;\n');
  const head = git(root, 'rev-parse', 'HEAD');

  await expect(commitDecisionTurn(engine, turn.commit)).rejects.toThrow('has not ended');
  await turn.end();
  await expect(
    commitDecisionTurn(engine, turn.commit, {
      deps: {
        hooks: { afterCommit: () => Promise.reject(new ManualCommitInterrupted('the commit')) },
      },
    }),
  ).rejects.toThrow();
  const sha = git(root, 'rev-parse', 'HEAD');
  expect(git(root, 'rev-parse', 'HEAD~1')).toBe(head);

  for (const _again of [1, 2]) {
    expect(await commitDecisionTurn(engine, turn.commit)).toMatchObject({
      kind: 'done',
      commit: { state: 'committed', sha },
    });
  }

  expect(git(root, 'rev-parse', 'HEAD')).toBe(sha);
  expect(filesOf(sha).sort()).toEqual(
    ['index.yaml', 'export/task.md', 'export/task.yaml']
      .map((path) => `${spec.directory}/tasks/${path}`)
      .sort(),
  );
  expect(dirty()).toContain('src/export.ts');
  expect(subjectOf(sha)).toMatch(
    /^spec\(specification\): decision "The export has no Task" by agent/u,
  );
  const message = git(root, 'log', '-1', '--format=%B', sha);
  expect(message).toContain('Nevo-Action: decision-commit');
  expect(message).toContain(`Nevo-Note: ${turn.commit.note.id}`);
  expect(message).toContain(`Nevo-Decision: ${turn.commit.decisionId}`);
}, 600_000);

it('commits nothing when a file is shared with the owner or was edited since', async () => {
  await autoCommitDocuments(false);
  const shared = await newSpecification('Decision with a shared index');
  await createTask(await openWorkflow(engine), { ...newTask(shared, 'api'), actor: owner });
  const first = await drafting(shared, 'export');
  await first.end();
  const head = git(root, 'rev-parse', 'HEAD');

  await expect(commitDecisionTurn(engine, first.commit)).rejects.toMatchObject({
    code: 'ATTEMPT_COMMIT_MIXED_AUTHORS',
    message: expect.stringContaining(`${shared.directory}/tasks/index.yaml`) as string,
  });

  const edited = await newSpecification('Decision with an edited Task');
  const before = git(root, 'rev-parse', 'HEAD');
  const second = await drafting(edited, 'export');
  await put(`${edited.directory}/tasks/export/task.md`, '# By hand\n');
  await second.end();
  await expect(commitDecisionTurn(engine, second.commit)).rejects.toMatchObject({
    code: 'MANUAL_COMMIT_CONFLICT',
  });
  expect(git(root, 'rev-parse', 'HEAD')).toBe(before);
  expect(git(root, 'merge-base', '--is-ancestor', head, before)).toBe('');
}, 600_000);
