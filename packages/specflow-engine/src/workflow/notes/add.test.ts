import { AGENT_NOTES_PER_SPECIFICATION_MAX } from '@nevo/specflow-contracts/documents';
import { beforeAll, describe, expect, it } from 'vitest';

import type { ExecutionCatalogue } from '../definitions/catalogue';
import { memoryAgentDependencies } from '../agent/memory.test-support';
import { startAgentAttempt } from '../agent/start';
import { abandonSpecification } from '../operations/abandon';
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
import { agentNote } from '../state/store-contract.test-support';
import { addAgentNote, type AgentNoteTurn } from './add';
import { listAgentNotes, readAgentNote } from './read';

let catalogue: ExecutionCatalogue;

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
    expect(await listAgentNotes(workflow, SPEC)).toEqual([added.note]);
    expect(await readAgentNote(workflow, SPEC, NOTE_ID)).toEqual(added.note);
    expect(await listAgentNotes(workflow, SPEC, { targetTaskId: 'api' })).toEqual([]);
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
    expect(await listAgentNotes(workflow, SPEC)).toEqual([]);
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
    expect(await listAgentNotes(workflow, SPEC)).toHaveLength(
      AGENT_NOTES_PER_SPECIFICATION_MAX + 1,
    );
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
      expect(await listAgentNotes(workflow, SPEC)).toEqual([added.note]);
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
});
