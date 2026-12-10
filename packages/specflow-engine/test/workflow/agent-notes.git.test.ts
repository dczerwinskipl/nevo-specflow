// Integration (real project, real Git, automatic commits off): where an agent note (ADR 0031) is
// committed. A finished attempt's commit takes its note with its code; a note an attempt left
// without its own commit never blocks the next attempt and goes with the owner's next commit of
// execution state, which takes no foreign implementation work.
import { randomUUID } from 'node:crypto';
import { access } from 'node:fs/promises';
import { join } from 'node:path';

import { expect, it } from 'vitest';

import { addAgentNote, finishStep, openWorkflow, takeOverAgentAttempt } from '../../src/testing';
import {
  agentAttempt,
  attemptCommits,
  autoCommitDocuments,
  commitsSince,
  dirty,
  engine,
  filesOf,
  newSpecification,
  owner,
  put,
  root,
  type AgentTurnOptions,
  type Spec,
  useAttemptProject,
} from '../support/agent-attempt-project';
import { git } from '../support/git-project';

useAttemptProject('specflow-agent-notes-');

type TurnWork = Parameters<AgentTurnOptions['work']>[0];

/** The Turn records one note through the Engine, as the broker's `notes.add` does. */
async function note(spec: Spec, owned: TurnWork, title: string): Promise<string> {
  const noteId = randomUUID();
  await addAgentNote(await openWorkflow(engine, { ownedExecution: owned.ownedExecution }), {
    turn: owned.turn,
    noteId,
    input: { kind: 'issue', title, body: 'Seen while working; not part of this Task.' },
  });

  return `${spec.directory}/.execution/notes/${noteId}.yaml`;
}

it('commits the note with the code in the finished attempt’s one commit', async () => {
  await autoCommitDocuments(false);
  const spec = await newSpecification('Note with the attempt');
  let notePath = '';

  const attempt = await agentAttempt(spec, {
    step: 'requirements',
    archetype: 'spec-writer',
    declared: ['src/noted.ts'],
    work: async (owned) => {
      notePath = await note(spec, owned, 'The login form ignores the locale');
      await put('src/noted.ts', 'export const noted = 1;\n');
    },
  });
  await attempt.finalize(attempt.agent);

  const [attemptCommit, ...others] = attemptCommits(attempt.attemptId);
  expect(others).toEqual([]);
  expect(filesOf(attemptCommit!)).toEqual(expect.arrayContaining(['src/noted.ts', notePath]));
  expect(dirty()).not.toContain(notePath);
}, 600_000);

it('keeps a note an attempt left uncommitted, never blocks the next attempt with it, and commits it with the owner’s execution state but not the agent’s code', async () => {
  await autoCommitDocuments(false);
  const spec = await newSpecification('Note after take over');
  const head = git(root, 'rev-parse', 'HEAD');
  let notePath = '';

  // The agent records a note and changes code, then its Turn ends without a result.
  const attempt = await agentAttempt(spec, {
    step: 'requirements',
    archetype: 'spec-writer',
    propose: false,
    work: async (owned) => {
      notePath = await note(spec, owned, 'Session refresh has no rate limit');
      await put('src/foreign.ts', 'export const foreign = 1;\n');
    },
  });
  expect(await attempt.finalize(attempt.agent)).toEqual({ kind: 'turn-ended' });
  expect(dirty()).toEqual(expect.arrayContaining([notePath, 'src/foreign.ts']));

  // The owner's next attempt starts although the note is uncommitted.
  const taken = await takeOverAgentAttempt(attempt.agent, {
    subject: spec.subject,
    step: 'requirements',
    attempt: 1,
    actor: owner,
  });
  expect(taken.context.attempt).toBe(2);
  await access(join(root, notePath));

  const finished = await finishStep(await openWorkflow(engine), {
    subject: spec.subject,
    step: 'requirements',
    attempt: 2,
    input: {},
    actor: owner,
  });
  const [commit] = finished.postActions!;
  const sha = commit?.status === 'completed' ? commit.commit?.sha : undefined;
  expect(sha).toBeDefined();
  // The owner's commit takes the orphan note, never the agent's implementation work.
  const files = filesOf(sha!);
  expect(files).toContain(notePath);
  expect(files).not.toContain('src/foreign.ts');
  expect(attemptCommits(attempt.attemptId)).toEqual([]);
  expect(commitsSince(head)).toHaveLength(1);
  expect(dirty()).toContain('src/foreign.ts');
  expect(dirty()).not.toContain(notePath);
}, 600_000);
