import { mkdir, mkdtemp, readdir, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { AGENT_NOTES_PER_SPECIFICATION_MAX } from '@nevo/specflow-contracts/documents';
import { beforeAll, describe, expect, it } from 'vitest';

import type { ExecutionCatalogue } from '../definitions/catalogue';
import { memoryAgentDependencies } from '../agent/memory.test-support';
import { startAgentAttempt } from '../agent/start';
import { abandonSpecification } from '../operations/abandon';
import { setTaskStatus } from '../operations/task-status';
import {
  SPEC,
  memoryDependencies,
  owner,
  seedExecutionCatalogue,
  specification,
  specificationWithTasks,
  startSpecification,
} from '../operations/operations.test-support';
import type { AgentActor } from '../state/model';
import { parseAgentNote, serializeAgentNote } from '../state/note-codec';
import { createFilesystemWorkflowStoreForTest } from '../state/filesystem-store';
import { hasPendingExecutionChange } from '../state/pending-task-change';
import type { ExecutionChange, ExecutionStateCommits } from '../state/store';
import { agentNote } from '../state/store-contract.test-support';
import { addAgentNote, type AgentNoteTurn } from './add';
import { listAgentNotes, readAgentNote } from './read';

let catalogue: ExecutionCatalogue;

/** The stored notes a list returns (without their state). */
const notesOf = async (
  workflow: Parameters<typeof listAgentNotes>[0],
  filter?: Parameters<typeof listAgentNotes>[2],
) => (await listAgentNotes(workflow, SPEC, filter)).notes.map((entry) => entry.note);

beforeAll(async () => {
  catalogue = await seedExecutionCatalogue();
});

const ATTEMPT_ID = '2a1d7b63-7b54-4d66-8e4f-2c8b6e3a9d02';
const NOTE_ID = '0b9a8c7d-6e5f-4a3b-9c2d-1e0f9a8b7c6d';
const writer: AgentActor = {
  class: 'agent',
  details: { archetype: 'spec-writer', provider: 'claude', model: 'opus', sessionId: 'session-a' },
};
const turn: AgentNoteTurn = {
  attemptId: ATTEMPT_ID,
  subject: specification,
  sessionId: 'session-a',
  actor: writer,
};
const input = {
  kind: 'issue' as const,
  title: '  Login ignores the locale  ',
  body: 'The login form formats dates in en-US.',
  refs: [{ path: 'src/login.ts', line: 3, endLine: 9 }],
};

/** The memory workflow with the agent attempt `requirements#1` of {@link writer} active. */
async function activeAttempt() {
  const { dependencies, workflow } = memoryAgentDependencies(catalogue, ATTEMPT_ID);
  await startAgentAttempt(dependencies, {
    subject: specification,
    archetype: 'feature',
    actor: writer,
    expected: { step: 'requirements' },
    workspaceId: '1f0c6a52-6a43-4c55-9d3e-1b7a5d2f8c01',
    turn: { invocationId: '3b2e8c74-8c65-4e77-9f5a-3d9c7f4bae03', turnId: 'turn-1' },
  });

  return workflow;
}

describe('addAgentNote', () => {
  it('records the note with its source and actor from the attempt, and replays the same request', async () => {
    const workflow = await activeAttempt();
    const added = await addAgentNote(workflow, { turn, noteId: NOTE_ID, input });

    expect(added).toEqual({
      kind: 'recorded',
      note: {
        schemaVersion: 1,
        id: NOTE_ID,
        kind: 'issue',
        title: 'Login ignores the locale',
        body: input.body,
        source: {
          step: 'requirements',
          stepTitle: 'Gather requirements',
          attempt: 1,
          attemptId: ATTEMPT_ID,
          sessionId: 'session-a',
        },
        target: {},
        refs: input.refs,
        createdAt: expect.any(String) as unknown,
        actor: { archetype: 'spec-writer', provider: 'claude', model: 'opus' },
      },
    });
    expect(await addAgentNote(workflow, { turn, noteId: NOTE_ID, input })).toEqual({
      kind: 'replayed',
      note: added.note,
    });
    await expect(
      addAgentNote(workflow, { turn, noteId: NOTE_ID, input: { ...input, kind: 'idea' } }),
    ).rejects.toMatchObject({ code: 'WORKFLOW_NOTE_EXISTS' });
    expect(await notesOf(workflow)).toEqual([added.note]);
    expect((await readAgentNote(workflow, SPEC, NOTE_ID)).note).toEqual(added.note);
    expect(await notesOf(workflow, { targetTaskId: 'api' })).toEqual([]);
    // Notes are not part of the execution snapshot (#333).
    expect(Object.keys(await workflow.store.read(SPEC))).not.toContain('notes');
  });

  it.each([
    ['an unknown target Task', { ...input, targetTaskId: 'nope' }, 'WORKFLOW_INPUT_INVALID'],
    ['a title over the bound', { ...input, title: 'x'.repeat(201) }, 'WORKFLOW_INPUT_INVALID'],
    [
      'a path outside the checkout',
      { ...input, refs: [{ path: '../x' }] },
      'WORKFLOW_INPUT_INVALID',
    ],
    [
      'a range that ends first',
      { ...input, refs: [{ path: 'a', line: 5, endLine: 2 }] },
      'WORKFLOW_INPUT_INVALID',
    ],
  ])('refuses %s', async (_case, given, code) => {
    const workflow = await activeAttempt();

    await expect(
      addAgentNote(workflow, { turn, noteId: NOTE_ID, input: given }),
    ).rejects.toMatchObject({ code });
    expect(await notesOf(workflow)).toEqual([]);
  });

  it('refuses another attempt than the active one, and a full Specification', async () => {
    const workflow = await activeAttempt();

    await expect(
      addAgentNote(workflow, { turn: { ...turn, attemptId: 'other' }, noteId: NOTE_ID, input }),
    ).rejects.toMatchObject({ code: 'WORKFLOW_ATTEMPT_MISMATCH' });

    const full = Array.from({ length: AGENT_NOTES_PER_SPECIFICATION_MAX }, (_, index) =>
      agentNote(
        `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`,
        '2026-12-09T09:00:00.000Z',
      ),
    );
    await workflow.store.apply(SPEC, { notes: full });
    await expect(addAgentNote(workflow, { turn, noteId: NOTE_ID, input })).rejects.toMatchObject({
      code: 'WORKFLOW_INPUT_INVALID',
    });

    // A merge of parallel checkouts can hold more than an add admits: reads tolerate it.
    await workflow.store.apply(SPEC, {
      notes: [agentNote('00000000-0000-4000-8000-ffffffffffff', '2026-12-09T09:30:00.000Z')],
    });
    expect(await notesOf(workflow)).toHaveLength(AGENT_NOTES_PER_SPECIFICATION_MAX + 1);
  });

  it('refuses a Specification whose workflow ended', async () => {
    const workflow = memoryDependencies(catalogue);
    await startSpecification(workflow, owner);
    await abandonSpecification(workflow, { specId: SPEC, reason: 'Dropped.', actor: owner });

    await expect(addAgentNote(workflow, { turn, noteId: NOTE_ID, input })).rejects.toMatchObject({
      code: 'WORKFLOW_SPECIFICATION_ENDED',
    });
  });

  describe('from a Session outside any attempt (an ad-hoc conversation)', () => {
    const conversation: AgentActor = {
      class: 'agent',
      details: { provider: 'codex', model: 'gpt-5', sessionId: 'session-chat' },
    };
    const sessionTurn: AgentNoteTurn = {
      kind: 'session',
      specId: SPEC,
      sessionId: 'session-chat',
      actor: conversation,
    };

    it('records the note with only its Session as the source, with no attempt, and replays it', async () => {
      // The workflow runs (the owner works a step) but no agent attempt is active.
      const workflow = memoryDependencies(catalogue);
      await startSpecification(workflow, owner);
      const added = await addAgentNote(workflow, { turn: sessionTurn, noteId: NOTE_ID, input });

      expect(added).toEqual({
        kind: 'recorded',
        note: expect.objectContaining({
          source: { kind: 'session', sessionId: 'session-chat' },
          target: {},
          actor: { provider: 'codex', model: 'gpt-5' },
        }) as unknown,
      });
      expect(await addAgentNote(workflow, { turn: sessionTurn, noteId: NOTE_ID, input })).toEqual({
        kind: 'replayed',
        note: added.note,
      });
      // The same id from another Session, or from an attempt, is not the same note.
      await expect(
        addAgentNote(workflow, {
          turn: { ...sessionTurn, sessionId: 'session-other' },
          noteId: NOTE_ID,
          input,
        }),
      ).rejects.toMatchObject({ code: 'WORKFLOW_NOTE_EXISTS' });
      await expect(addAgentNote(workflow, { turn, noteId: NOTE_ID, input })).rejects.toMatchObject({
        code: 'WORKFLOW_NOTE_EXISTS',
      });
      expect(await notesOf(workflow)).toEqual([added.note]);
    });

    it('records a note before the workflow started, and about one of the Tasks', async () => {
      const fresh = memoryDependencies(catalogue);
      expect((await addAgentNote(fresh, { turn: sessionTurn, noteId: NOTE_ID, input })).kind).toBe(
        'recorded',
      );

      const workflow = memoryDependencies(catalogue);
      await specificationWithTasks(workflow);
      const about = await addAgentNote(workflow, {
        turn: sessionTurn,
        noteId: NOTE_ID,
        input: { ...input, targetTaskId: 'api' },
      });
      expect(about.note.target).toEqual({ taskId: 'api' });
      await expect(
        addAgentNote(workflow, {
          turn: sessionTurn,
          noteId: '1c9a8c7d-6e5f-4a3b-9c2d-1e0f9a8b7c6d',
          input: { ...input, targetTaskId: 'nope' },
        }),
      ).rejects.toMatchObject({ code: 'WORKFLOW_INPUT_INVALID' });

      // A cancelled Task takes no note, as no retarget or resolution names it (#374).
      await setTaskStatus(workflow, {
        specId: SPEC,
        taskId: 'api',
        status: 'cancelled',
        reason: 'Not needed.',
        actor: owner,
      });
      await expect(
        addAgentNote(workflow, {
          turn: sessionTurn,
          noteId: '2d9a8c7d-6e5f-4a3b-9c2d-1e0f9a8b7c6d',
          input: { ...input, targetTaskId: 'api' },
        }),
      ).rejects.toMatchObject({
        code: 'WORKFLOW_INPUT_INVALID',
        message: expect.stringContaining(
          'was cancelled, so no agent of it will handle the note',
        ) as unknown,
      });
    });

    it('refuses a Specification whose workflow ended', async () => {
      const workflow = memoryDependencies(catalogue);
      await startSpecification(workflow, owner);
      await abandonSpecification(workflow, { specId: SPEC, reason: 'Dropped.', actor: owner });

      await expect(
        addAgentNote(workflow, { turn: sessionTurn, noteId: NOTE_ID, input }),
      ).rejects.toMatchObject({ code: 'WORKFLOW_SPECIFICATION_ENDED' });
    });

    it('stores the change under the note id, so its commit is the note’s document operation', async () => {
      const workflow = memoryDependencies(catalogue);
      const applied: (string | undefined)[] = [];
      const store = workflow.store;
      const spied = {
        ...workflow,
        store: {
          ...store,
          apply: async (specId: string, change: Parameters<typeof store.apply>[1]) => {
            applied.push(change.operationId);

            return store.apply(specId, change);
          },
        },
      };
      await addAgentNote(spied, { turn: sessionTurn, noteId: NOTE_ID, input });
      expect(applied).toEqual([NOTE_ID]);
    });
  });

  it('reads a note stored before Session notes existed unchanged, and reads or stores none with a mixed source', () => {
    const stored = [
      'schemaVersion: 1',
      `id: ${NOTE_ID}`,
      'kind: idea',
      'title: Share the refresh helper',
      'body: Both clients repeat it.',
      'source:',
      '  step: implement',
      '  attempt: 2',
      `  attemptId: ${ATTEMPT_ID}`,
      '  sessionId: session-2',
      '  taskId: api',
      'target: {}',
      'refs: []',
      'createdAt: 2026-12-09T09:05:00.000Z',
      '',
    ].join(String.fromCharCode(10));
    expect(parseAgentNote(stored, NOTE_ID).source).toEqual({
      step: 'implement',
      attempt: 2,
      attemptId: ATTEMPT_ID,
      sessionId: 'session-2',
      taskId: 'api',
    });

    // A stored file mixing both shapes is not a note.
    const mixed = stored.replace(
      'source:',
      'source:' + String.fromCharCode(10) + '  kind: session',
    );
    expect(() => parseAgentNote(mixed, NOTE_ID)).toThrow(
      expect.objectContaining({ code: 'WORKFLOW_STATE_CORRUPT' }) as Error,
    );

    const note = parseAgentNote(stored, NOTE_ID);
    expect(() =>
      serializeAgentNote({
        ...note,
        source: { kind: 'session', sessionId: 'session-2', step: 'implement' } as never,
      }),
    ).toThrow(expect.objectContaining({ code: 'WORKFLOW_INPUT_INVALID' }) as Error);
  });

  describe('a replay of a note whose change stopped midway', () => {
    const sessionTurn: AgentNoteTurn = {
      kind: 'session',
      specId: SPEC,
      sessionId: 'session-chat',
      actor: {
        class: 'agent',
        details: { provider: 'codex', model: 'gpt-5', sessionId: 'session-chat' },
      },
    };

    it('finishes the stored change once (note file, commit record, journal) and replays', async () => {
      const root = await realpath(await mkdtemp(join(tmpdir(), 'agent-note-replay-')));
      try {
        const stateRoot = join(root, 'state');
        const specificationDirectory = join(root, 'checkout', 'specs', 'one');
        await mkdir(specificationDirectory, { recursive: true });
        // A commit policy that, like the document journal store, records an operation id once.
        const recorded = new Map<string, readonly string[]>();
        let records = 0;
        const commits: ExecutionStateCommits = {
          admit: (_specId, _paths, operationId) =>
            Promise.resolve({
              record: (_summary, writes) => {
                records += 1;
                if (!recorded.has(operationId)) {
                  recorded.set(
                    operationId,
                    writes.map((write) => write.path),
                  );
                }

                return Promise.resolve();
              },
            }),
        };
        const options = {
          stateRoot,
          specificationDirectory: () => Promise.resolve(specificationDirectory),
          commits,
        };
        let stop = true;
        // Stops after the journal is published, before the note file and its commit record.
        const store = createFilesystemWorkflowStoreForTest(options, () =>
          stop ? Promise.reject(new Error('stopped')) : Promise.resolve(),
        );
        const workflow = {
          ...memoryDependencies(catalogue),
          store,
          holds: {
            pendingExecutionChange: (specId: string) =>
              hasPendingExecutionChange(stateRoot, specId),
            operationInProgress: () => Promise.resolve(false),
            closeInProgress: () => Promise.resolve(false),
          },
        };
        const notes = () =>
          readdir(join(specificationDirectory, '.execution', 'notes')).catch(() => []);

        await expect(
          addAgentNote(workflow, { turn: sessionTurn, noteId: NOTE_ID, input }),
        ).rejects.toThrow('stopped');
        expect(await hasPendingExecutionChange(stateRoot, SPEC)).toBe(true);
        expect(await notes()).toEqual([]);
        expect(records).toBe(0);

        stop = false;
        const replay = await addAgentNote(workflow, { turn: sessionTurn, noteId: NOTE_ID, input });
        expect(replay).toMatchObject({ kind: 'replayed', note: { id: NOTE_ID } });
        expect(await hasPendingExecutionChange(stateRoot, SPEC)).toBe(false);
        expect(await notes()).toEqual([`${NOTE_ID}.yaml`]);
        expect([...recorded]).toEqual([[NOTE_ID, [`.execution/notes/${NOTE_ID}.yaml`]]]);
        expect(records).toBe(1);

        // Once finished, another replay changes nothing.
        expect(
          (await addAgentNote(workflow, { turn: sessionTurn, noteId: NOTE_ID, input })).kind,
        ).toBe('replayed');
        expect(records).toBe(1);
        expect(await notes()).toEqual([`${NOTE_ID}.yaml`]);
      } finally {
        await rm(root, { recursive: true, force: true });
      }
    });

    it('finishes a pending change on an attempt’s replay too, and none when nothing is pending', async () => {
      const workflow = await activeAttempt();
      const added = await addAgentNote(workflow, { turn, noteId: NOTE_ID, input });
      const applied: ExecutionChange[] = [];
      let pending = true;
      const spied = {
        ...workflow,
        holds: { ...workflow.holds, pendingExecutionChange: () => Promise.resolve(pending) },
        store: {
          ...workflow.store,
          apply: (specId: string, change: ExecutionChange) => {
            applied.push(change);

            return workflow.store.apply(specId, change);
          },
        },
      };

      expect(await addAgentNote(spied, { turn, noteId: NOTE_ID, input })).toEqual({
        kind: 'replayed',
        note: added.note,
      });
      expect(applied).toEqual([{}]);
      pending = false;
      await addAgentNote(spied, { turn, noteId: NOTE_ID, input });
      expect(applied).toEqual([{}]);
    });
  });
});
