// Integration (real project, real Git): where an agent note (ADR 0031) is committed. A finished
// attempt's commit takes its note with its code; a note an attempt left without its own commit never
// blocks the next attempt and goes with the owner's next commit of execution state, which takes no
// foreign implementation work. A note of a Session's ad-hoc Turn (no attempt) follows the commit
// policy like that Session's document writes: the queue commits only its file with automatic commits
// on (a failed commit keeps the note and says so), and the owner's next commit takes it with them off.
import { randomUUID } from 'node:crypto';
import { access, readdir } from 'node:fs/promises';
import { join } from 'node:path';

import { expect, it } from 'vitest';

import { drainQueue, runQueueOnce } from '../../src/specs/documents/queue/worker';
import {
  addAgentNote,
  admitWorkspaceExecution,
  changeAgentNote,
  finishStep,
  inspectExecution,
  markWorkspaceExecutionDispatched,
  openWorkflow,
  readDocumentOperationStatus,
  settleWorkspaceExecution,
  takeOverAgentAttempt,
  type AgentActor,
  type WorkspaceExecutionIntent,
} from '../../src/testing';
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
  ownerStep,
  subjectOf,
  put,
  root,
  type AgentTurnOptions,
  type Spec,
  useAttemptProject,
} from '../support/agent-attempt-project';
import { readLedgerRecord } from '../../src/specs/durable';
import { isolatedQueue } from '../support/document-queue';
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

/**
 * The Turn resolves the note at `notePath` as `implemented` (ADR 0032), as the broker's
 * `notes.resolve` does: the event file goes the same way as the Turn's other workflow state.
 */
async function resolveImplemented(spec: Spec, owned: TurnWork, notePath: string): Promise<string> {
  const noteId = notePath.slice(notePath.lastIndexOf('/') + 1, -'.yaml'.length);
  const eventId = randomUUID();
  await changeAgentNote(await openWorkflow(engine, { ownedExecution: owned.ownedExecution }), {
    by: owned.turn,
    noteId,
    eventId,
    change: { kind: 'resolve', resolution: 'implemented', reason: 'Fixed in this attempt.' },
  });

  return `${spec.directory}/.execution/notes/${noteId}.${eventId}.yaml`;
}

it('commits the note and its implemented resolution with the code in the finished attempt’s one commit', async () => {
  await autoCommitDocuments(false);
  const spec = await newSpecification('Note with the attempt');
  let notePath = '';
  let eventPath = '';

  const attempt = await agentAttempt(spec, {
    step: 'requirements',
    archetype: 'spec-writer',
    declared: ['src/noted.ts'],
    work: async (owned) => {
      notePath = await note(spec, owned, 'The login form ignores the locale');
      await put('src/noted.ts', 'export const noted = 1;\n');
      eventPath = await resolveImplemented(spec, owned, notePath);
    },
  });
  await attempt.finalize(attempt.agent);

  const [attemptCommit, ...others] = attemptCommits(attempt.attemptId);
  expect(others).toEqual([]);
  expect(filesOf(attemptCommit!)).toEqual(
    expect.arrayContaining(['src/noted.ts', notePath, eventPath]),
  );
  expect(dirty()).not.toContain(notePath);
  expect(dirty()).not.toContain(eventPath);
}, 600_000);

it('keeps a note an attempt left uncommitted, never blocks the next attempt with it, and commits it with the owner’s execution state but not the agent’s code', async () => {
  await autoCommitDocuments(false);
  const spec = await newSpecification('Note after take over');
  const head = git(root, 'rev-parse', 'HEAD');
  let notePath = '';
  let eventPath = '';

  // The agent records a note, changes code and resolves the note as implemented, then its Turn
  // ends without a result: the resolution is not trustworthy (ADR 0032), its fix is not committed.
  const attempt = await agentAttempt(spec, {
    step: 'requirements',
    archetype: 'spec-writer',
    propose: false,
    work: async (owned) => {
      notePath = await note(spec, owned, 'Session refresh has no rate limit');
      await put('src/foreign.ts', 'export const foreign = 1;\n');
      eventPath = await resolveImplemented(spec, owned, notePath);
    },
  });
  expect(await attempt.finalize(attempt.agent)).toEqual({ kind: 'turn-ended' });
  expect(dirty()).toEqual(expect.arrayContaining([notePath, eventPath, 'src/foreign.ts']));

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
  expect(files).toContain(eventPath);
  expect(files).not.toContain('src/foreign.ts');
  expect(attemptCommits(attempt.attemptId)).toEqual([]);
  expect(commitsSince(head)).toHaveLength(1);
  expect(dirty()).toContain('src/foreign.ts');
  expect(dirty()).not.toContain(notePath);
  expect(dirty()).not.toContain(eventPath);
}, 600_000);

/**
 * A Turn of a Session associated with `spec`, outside any attempt (an ad-hoc conversation): its
 * execution claim admitted and dispatched, and its `notes.add` and `notes.resolve` as the broker
 * makes them.
 */
async function adHocTurn(spec: Spec) {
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

  return {
    note: async (noteId: string, title: string) =>
      addAgentNote(await openWorkflow(engine, { ownedExecution: { operationId: invocationId } }), {
        turn: { kind: 'session', specId: spec.specId, sessionId, actor },
        noteId,
        input: { kind: 'idea', title, body: 'Seen in a conversation about the Specification.' },
      }),
    resolve: async (noteId: string, eventId: string) =>
      changeAgentNote(
        await openWorkflow(engine, { ownedExecution: { operationId: invocationId } }),
        {
          by: { kind: 'session', specId: spec.specId, sessionId, actor },
          noteId,
          eventId,
          change: { kind: 'resolve', resolution: 'already-addressed', reason: 'Covered already.' },
        },
      ),
    end: () =>
      settleWorkspaceExecution(
        engine,
        intent,
        { invocationId, process: 'stopped', outcome: 'completed' },
        target,
      ),
  };
}

const notesOf = async (spec: Spec) => readdir(join(root, spec.directory, '.execution', 'notes'));
const commitOf = async (noteId: string) =>
  (await readDocumentOperationStatus(engine, noteId)).commit;

it('with automatic commits on, commits a Session’s ad-hoc note alone, never a foreign file, and replays it without a second note', async () => {
  await autoCommitDocuments(true);
  const spec = await newSpecification('Ad-hoc note committed');
  const head = git(root, 'rev-parse', 'HEAD');
  await put('src/foreign.ts', 'export const foreign = 1;\n');
  const turn = await adHocTurn(spec);
  const noteId = randomUUID();
  const notePath = `${spec.directory}/.execution/notes/${noteId}.yaml`;

  expect((await turn.note(noteId, 'The redirect allowlist is too wide')).kind).toBe('recorded');
  expect(await commitOf(noteId)).toMatchObject({ state: 'pending' });

  await drainQueue(engine, isolatedQueue(), undefined, { flush: true });
  const [sha, ...others] = commitsSince(head);
  expect(others).toEqual([]);
  expect(filesOf(sha!)).toEqual([notePath]);
  expect(dirty()).toEqual(['src/foreign.ts']);
  expect(await commitOf(noteId)).toMatchObject({ state: 'committed', sha });

  expect((await turn.note(noteId, 'The redirect allowlist is too wide')).kind).toBe('replayed');
  await drainQueue(engine, isolatedQueue(), undefined, { flush: true });
  expect(commitsSince(head)).toEqual([sha]);
  expect(await notesOf(spec)).toEqual([`${noteId}.yaml`]);

  // Its resolution (ADR 0032) is queued and committed alone, like the note.
  const eventId = randomUUID();
  expect((await turn.resolve(noteId, eventId)).kind).toBe('recorded');
  expect(await commitOf(eventId)).toMatchObject({ state: 'pending' });
  await drainQueue(engine, isolatedQueue(), undefined, { flush: true });
  // Newest first: the resolution's commit on top of the note's.
  const [resolvedSha, ...earlier] = commitsSince(head);
  expect(earlier).toEqual([sha]);
  expect(filesOf(resolvedSha!)).toEqual([
    `${spec.directory}/.execution/notes/${noteId}.${eventId}.yaml`,
  ]);
  expect(dirty()).toEqual(['src/foreign.ts']);
  expect(await commitOf(eventId)).toMatchObject({ state: 'committed', sha: resolvedSha });
}, 600_000);

it('keeps a Session’s ad-hoc note whose commit failed, reports the failure and replays it without a second note', async () => {
  await autoCommitDocuments(true);
  const spec = await newSpecification('Ad-hoc note commit fails');
  const head = git(root, 'rev-parse', 'HEAD');
  const turn = await adHocTurn(spec);
  const noteId = randomUUID();
  await turn.note(noteId, 'Sign-in ignores the locale');

  // The branch changed under the queued commit: it fails, and nothing removes the note.
  git(root, 'checkout', '-q', '-b', 'somewhere-else');
  expect(await runQueueOnce(engine, isolatedQueue(), undefined, { flush: true })).toMatchObject({
    status: 'failed',
    reason: 'branch-changed',
  });
  await access(join(root, spec.directory, '.execution', 'notes', `${noteId}.yaml`));
  expect(await commitOf(noteId)).toMatchObject({ state: 'failed', reason: 'branch-changed' });

  expect((await turn.note(noteId, 'Sign-in ignores the locale')).kind).toBe('replayed');
  expect(await notesOf(spec)).toEqual([`${noteId}.yaml`]);
  expect(commitsSince(head)).toEqual([]);
}, 600_000);

it('with automatic commits off, leaves a Session’s ad-hoc note uncommitted and the owner’s next commit of execution state takes it, without the foreign file', async () => {
  await autoCommitDocuments(false);
  const spec = await newSpecification('Ad-hoc note uncommitted');
  await put('src/foreign.ts', 'export const foreign = 1;\n');
  const turn = await adHocTurn(spec);
  const noteId = randomUUID();
  const notePath = `${spec.directory}/.execution/notes/${noteId}.yaml`;
  await turn.note(noteId, 'Audit log misses failed sign-ins');
  expect(await commitOf(noteId)).toMatchObject({ state: 'uncommitted' });
  expect(dirty()).toEqual(expect.arrayContaining([notePath, 'src/foreign.ts']));
  await turn.end();

  const finished = await ownerStep(spec);
  const [commit] = finished.postActions!;
  const sha = commit?.status === 'completed' ? commit.commit?.sha : undefined;
  expect(sha).toBeDefined();
  expect(filesOf(sha!)).toContain(notePath);
  expect(filesOf(sha!)).not.toContain('src/foreign.ts');
  expect(dirty()).toEqual(['src/foreign.ts']);
}, 600_000);

it('records a Session’s ad-hoc note uncommitted when the Git preflight refuses the commit, says why, and replays it without a second note', async () => {
  await autoCommitDocuments(true);
  const spec = await newSpecification('Ad-hoc note on a detached HEAD');
  const turn = await adHocTurn(spec);
  // No Engine commit is made on a detached HEAD: a document write is refused, a note is kept.
  git(root, 'checkout', '-q', '--detach');
  const head = git(root, 'rev-parse', 'HEAD');
  const noteId = randomUUID();
  const notePath = `${spec.directory}/.execution/notes/${noteId}.yaml`;

  expect((await turn.note(noteId, 'Sign-out keeps the refresh token')).kind).toBe('recorded');
  expect(await commitOf(noteId)).toMatchObject({
    state: 'uncommitted',
    reason: 'commit-blocked',
    blockedBy: 'detached',
  });
  const ledger = await readLedgerRecord(engine.context, engine.workspace.workspaceId, {
    kind: 'specification',
    id: spec.specId,
  });
  expect(ledger?.entries.find((entry) => entry.path === notePath)).toMatchObject({
    operationIds: [noteId],
  });

  expect((await turn.note(noteId, 'Sign-out keeps the refresh token')).kind).toBe('replayed');
  await drainQueue(engine, isolatedQueue(), undefined, { flush: true });
  expect(await notesOf(spec)).toEqual([`${noteId}.yaml`]);
  expect(git(root, 'rev-parse', 'HEAD')).toBe(head);
  expect(dirty()).toContain(notePath);
}, 600_000);

it('writes the owner’s decision and its Return as one change in one owner commit, without foreign work, and replays it without a second Return (#328 S2)', async () => {
  await autoCommitDocuments(false);
  const spec = await newSpecification('Decide with a return');
  await ownerStep(spec);
  const by = { kind: 'owner', specId: spec.specId, actor: owner } as const;
  const noteId = randomUUID();
  await addAgentNote(await openWorkflow(engine), {
    turn: by,
    noteId,
    input: {
      kind: 'issue',
      title: 'Export scope',
      body: 'Is the export in scope?',
      decision: { recommendation: 'none' },
    },
  });
  // Someone else's work in the checkout: never part of the owner's commit.
  await put('src/foreign.ts', 'export const foreign = 1;\n');
  // The owner's identity authors the commit; the Engine commits it.
  git(root, 'config', '--local', 'user.name', 'Ann Owner');
  git(root, 'config', '--local', 'user.email', 'ann@example.invalid');
  const head = git(root, 'rev-parse', 'HEAD');
  const eventId = randomUUID();
  const decide = async () =>
    changeAgentNote(await openWorkflow(engine), {
      by,
      noteId,
      eventId,
      change: {
        kind: 'decide',
        instruction: 'Leave the export out; agree the scope again.',
        route: { kind: 'return', step: 'requirements' },
      },
    });
  const record = `${spec.directory}/.execution/specification.yaml`;
  const history = `${spec.directory}/.execution/history/specification/`;
  const eventPath = `${spec.directory}/.execution/notes/${noteId}.${eventId}.yaml`;
  const returnsOf = async () =>
    (await inspectExecution(await openWorkflow(engine), spec.specId)).specification?.record.run;

  const decided = await decide();
  expect(decided.kind).toBe('recorded');
  expect(decided.postActions).toMatchObject([
    { action: 'commit-execution-state', status: 'completed' },
  ]);
  const [commit, ...others] = commitsSince(head);
  expect(others).toEqual([]);
  // The decision and its Return in one change, one commit, the owner's words.
  const files = filesOf(commit!);
  const entries = files.filter((path) => path.startsWith(history));
  expect(entries).toHaveLength(1);
  expect(files.sort()).toEqual([eventPath, record, ...entries].sort());
  expect(subjectOf(commit!)).toContain('decide on an agent note and return to step requirements');
  expect(git(root, 'log', '-1', '--format=%an <%ae>|%cn <%ce>', commit!)).toBe(
    'Ann Owner <ann@example.invalid>|Nevo SpecFlow Engine <engine@nevo.invalid>',
  );
  const trailers = git(root, 'log', '-1', '--format=%(trailers:only,unfold)', commit!);
  expect(trailers).toMatch(/^Nevo-Operation: [0-9a-f-]{36}$/mu);
  expect(trailers).toMatch(/^Nevo-Action: manual-commit$/mu);
  expect(trailers).toMatch(/^Nevo-Scope: specification$/mu);
  expect(trailers).toContain(`Nevo-Spec: ${spec.specId}`);
  expect(dirty()).toContain('src/foreign.ts');
  expect(dirty()).not.toContain(eventPath);
  const run = await returnsOf();
  expect(run?.position).toEqual({ state: 'ready', step: 'requirements' });
  expect(run?.returns).toHaveLength(1);
  expect(run?.returns[0]?.to).toBe('requirements');
  expect(run?.returns[0]?.feedback).toContain('Leave the export out; agree the scope again.');

  // The same request again: the stored decision, no second Return and no second commit.
  expect(await decide()).toMatchObject({ kind: 'replayed', event: { id: eventId } });
  expect(commitsSince(head)).toEqual([commit]);
  expect((await returnsOf())?.returns).toHaveLength(1);
}, 600_000);
