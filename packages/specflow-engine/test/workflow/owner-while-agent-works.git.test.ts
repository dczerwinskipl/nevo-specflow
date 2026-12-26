// Integration (real project, real Git, real agent attempts): what the owner writes while an agent has
// the checkout. A change of the agent's Task they allow is that attempt's work (ADR 0026 D24): its
// commit takes it, and nothing keeps the next agent from starting. A decision in place (ADR 0034) is
// the owner's own: committed after the Turn, never by the attempt.
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

import { expect, it } from 'vitest';

import { sha256Hex } from '../../src/hash';
import { commitExecutionState } from '../../src/specs/documents/execution-state-commit';
import {
  addAgentNote,
  answerTaskChange,
  changeAgentNote,
  commitLeftDecisions,
  openAgentAttempts,
  openWorkflow,
  proposeTaskChange,
} from '../../src/testing';
import {
  agentAttempt,
  attemptCommits,
  autoCommitDocuments,
  dirty,
  engine,
  filesOf,
  newSpecification,
  owner,
  ownerStep,
  root,
  type AgentTurnOptions,
  type Spec,
  useAttemptProject,
} from '../support/agent-attempt-project';
import { git } from '../support/git-project';

useAttemptProject('specflow-owner-while-agent-');

const text = (path: string) => readFile(join(root, path), 'utf8');

const implementing = (spec: Spec, taskId: string, options: Partial<AgentTurnOptions> = {}) =>
  agentAttempt(spec, {
    subject: { kind: 'task', specId: spec.specId, taskId },
    step: 'implement',
    archetype: 'implementer',
    work: () => Promise.resolve(),
    ...options,
  });

it('takes a decision and an allowed Task change while an agent has the checkout, and keeps nobody from starting (automatic document commits off)', async () => {
  await autoCommitDocuments(false);
  const spec = await newSpecification('Owner meanwhile');
  for (let step = 0; step < 3; step += 1) {
    await ownerStep(spec);
  }

  await ownerStep(spec, {
    tasks: [
      { id: 'a', title: 'A', type: 'implementation' },
      { id: 'b', title: 'B', type: 'implementation' },
    ],
  });
  await ownerStep(spec, { result: 'pass', feedback: 'Ready.' });

  const by = { kind: 'owner', specId: spec.specId, actor: owner } as const;
  const [noteId, eventId, proposalId] = [randomUUID(), randomUUID(), randomUUID()];
  await addAgentNote(await openWorkflow(engine), {
    turn: by,
    noteId,
    input: { kind: 'issue', title: 'Export', body: 'Which format?', decision: {} },
  });
  expect(dirty()).toEqual([]);

  const task = `${spec.directory}/tasks/a/task.md`;
  const decision = `${spec.directory}/.execution/notes/${noteId}.${eventId}.yaml`;
  const before = await text(task);
  const asked = await implementing(spec, 'a', {
    propose: false,
    work: async ({ turn, ownedExecution }) => {
      const decided = await changeAgentNote(await openWorkflow(engine), {
        by,
        noteId,
        eventId,
        change: { kind: 'decide', instruction: 'CSV.', route: { kind: 'in-place' } },
      });
      expect(decided.postActions).toEqual([
        { action: 'commit-execution-state', status: 'skipped', reason: 'agent-working' },
      ]);
      // Everything else of the owner still waits for the agent.
      await expect(
        changeAgentNote(await openWorkflow(engine), {
          by,
          noteId,
          eventId: randomUUID(),
          change: { kind: 'reject', reason: 'No.' },
        }),
      ).rejects.toMatchObject({ code: 'WORKFLOW_SPECIFICATION_BUSY' });

      await proposeTaskChange(await openAgentAttempts(engine), {
        turn: {
          attemptId: turn.attemptId,
          invocationId: ownedExecution.operationId,
          actor: turn.actor,
          subject: turn.subject,
          step: 'implement',
          attempt: 1,
        },
        proposalId,
        taskId: 'a',
        content: '# A\n\nThe corrected text.\n',
        expectedRevision: sha256Hex(before),
        reason: 'The text names a removed table.',
      });
    },
  });
  expect(await text(task)).toBe(before);
  expect(dirty()).toContain(decision);
  expect(await asked.finalize(asked.agent)).toEqual({ kind: 'turn-ended' });

  // The Turn ended: the decision gets its own commit, though the attempt is still open.
  await commitLeftDecisions(engine, engine.workspace.workspaceId);
  const commits = git(root, 'log', '--format=%H', '--', decision).split('\n').filter(Boolean);
  expect(commits.map((commit) => filesOf(commit))).toEqual([[decision]]);
  expect(dirty()).not.toContain(decision);

  const answered = await answerTaskChange(await openAgentAttempts(engine), {
    subject: { kind: 'task', specId: spec.specId, taskId: 'a' },
    attemptId: asked.attemptId,
    proposalId,
    answer: 'allow',
    actor: owner,
  });
  expect(answered.change.state).toBe('allowed');
  expect(await text(task)).toBe('# A\n\nThe corrected text.\n');

  // The same agent goes on: the text the owner allowed is no foreign change of its checkout.
  const next = await implementing(spec, 'a', { continues: { sessionId: asked.sessionId } });
  const finished = await next.finalize(next.agent);
  expect(finished).toHaveProperty('postActions', [
    expect.objectContaining({ action: 'attempt-commit', status: 'completed' }),
  ]);
  const attemptFiles = filesOf(attemptCommits(asked.attemptId)[0]!);
  expect(attemptFiles).toContain(task);
  expect(attemptFiles).not.toContain(decision);
  expect(dirty()).toEqual([]);
  await implementing(spec, 'b', { propose: false });
}, 600_000);

it('lets neither commit fail when the owner decides while the attempt commit is due', async () => {
  await autoCommitDocuments(false);
  const [spec, other] = [await newSpecification('Ending'), await newSpecification('Beside')];
  const notes = new Map<Spec, string>();
  for (const each of [spec, other]) {
    const noteId = randomUUID();
    notes.set(each, noteId);
    await addAgentNote(await openWorkflow(engine), {
      turn: { kind: 'owner', specId: each.specId, actor: owner },
      noteId,
      input: { kind: 'issue', title: 'Export', body: 'Which format?', decision: {} },
    });
  }

  expect(dirty()).toEqual([]);
  const decide = async (of: Spec, eventId: string, commits: boolean) => {
    const { postActions, ...workflow } = await openWorkflow(engine);

    return changeAgentNote(commits ? { ...workflow, postActions } : workflow, {
      by: { kind: 'owner', specId: of.specId, actor: owner },
      noteId: notes.get(of)!,
      eventId,
      change: { kind: 'decide', instruction: 'CSV.', route: { kind: 'in-place' } },
    });
  };

  const file = (of: Spec, eventId: string) =>
    `${of.directory}/.execution/notes/${notes.get(of)!}.${eventId}.yaml`;
  const [ownEvent, otherEvent] = [randomUUID(), randomUUID()];
  const order: string[] = [];
  let ownDecision: ReturnType<typeof decide> | undefined;
  let otherCommit: ReturnType<typeof commitExecutionState> | undefined;

  const attempt = await agentAttempt(spec, {
    step: 'requirements',
    archetype: 'spec-writer',
    work: () => Promise.resolve(),
    // The Turn is settled and its attempt commit is next: the owner's commit of a decision on another
    // Specification of this checkout holds the checkout now, and goes on only after a while.
    faults: async (boundary) => {
      if (boundary !== 'post-actions-pending') {
        return;
      }

      await decide(other, otherEvent, false);
      const { promise: held, resolve: holds } = Promise.withResolvers<void>();
      otherCommit = commitExecutionState(
        engine,
        other.specId,
        { phrase: 'decide', operationIds: [otherEvent], subject: {} },
        {
          deps: {
            hooks: {
              beforeCommit: async () => {
                holds();
                await delay(3000);
              },
            },
          },
        },
      ).finally(() => order.push('other'));
      await Promise.race([held, otherCommit]);
      ownDecision = decide(spec, ownEvent, true).finally(() => order.push('own'));
    },
  });
  const finished = await attempt.finalize(attempt.faulty);

  expect(finished).toHaveProperty('postActions', [
    expect.objectContaining({ action: 'attempt-commit', status: 'completed' }),
  ]);
  expect(await otherCommit).toMatchObject({ kind: 'committed', paths: [file(other, otherEvent)] });
  expect((await ownDecision)?.postActions).toMatchObject([
    { action: 'commit-execution-state', status: 'completed' },
  ]);
  expect(order).toEqual(['other', 'own']);
  const attemptFiles = filesOf(attemptCommits(attempt.attemptId)[0]!);
  expect(attemptFiles).not.toContain(file(spec, ownEvent));
  expect(attemptFiles).not.toContain(file(other, otherEvent));
  expect(dirty()).toEqual([]);
}, 600_000);
