import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  addAgentNote,
  changeAgentNote,
  createTask,
  deriveAgentScope,
  proposeAgentFinishWithDocuments,
  type AgentAttemptDependencies,
  type WorkflowDependencies,
} from '@nevo/specflow-engine';

import type { CapabilityBinding } from '../capability/registry';
import type { HandedOverArtifacts } from './handed-over';
import { createEngineBrokerWorkflow } from './workflow';

vi.mock('@nevo/specflow-engine', async (original) => ({
  ...(await original<typeof import('@nevo/specflow-engine')>()),
  addAgentNote: vi.fn(),
  changeAgentNote: vi.fn(),
  createTask: vi.fn(),
  proposeAgentFinishWithDocuments: vi.fn(),
}));

const NOTE_ID = '0b9a8c7d-6e5f-4a3b-9c2d-1e0f9a8b7c6d';
const actor = {
  class: 'agent',
  details: { provider: 'claude', model: 'm1', sessionId: 'session-1' },
} as const;
const input = { kind: 'issue', title: 'Login ignores the locale', body: 'en-US only.' } as const;

const binding = (scope: CapabilityBinding['scope']): CapabilityBinding => ({
  invocationId: 'inv-1',
  sessionId: 'session-1',
  turnId: 'turn-1',
  specId: 'S1',
  workspace: '/work/one',
  scope,
  actor,
});

function broker() {
  const noteCommit = vi.fn(() =>
    Promise.resolve({ state: 'pending' as const, reason: 'settling' }),
  );
  const version = vi.fn<HandedOverArtifacts['version']>(() =>
    Promise.resolve({
      type: 'markdown',
      title: 'Rules',
      mediaType: 'text/markdown',
      sourceSessionId: 'session-0',
      content: Buffer.from('# Rules'),
    }),
  );
  const workflow = createEngineBrokerWorkflow({
    workflow: () => Promise.resolve({} as WorkflowDependencies),
    attempts: () => Promise.resolve({} as AgentAttemptDependencies),
    artifacts: () => ({ version }),
    noteCommit,
  });

  return { workflow, noteCommit, version };
}

const EVENT_ID = '1c0b9d8e-7f6a-4b5c-8d3e-2f1a0b9c8d7e';
const state = {
  status: 'done' as const,
  storedStatus: 'done' as const,
  target: {},
  revision: EVENT_ID,
  changedAt: '2026-12-10T09:00:00.000Z',
};

beforeEach(() => {
  vi.mocked(addAgentNote).mockImplementation((_dependencies, request) =>
    Promise.resolve({ kind: 'recorded', note: { id: request.noteId } as never }),
  );
  vi.mocked(changeAgentNote).mockImplementation((_dependencies, request) =>
    Promise.resolve({
      kind: 'recorded',
      event: { id: request.eventId } as never,
      entry: { state } as never,
    }),
  );
});

describe('the broker’s agent notes (ADR 0031)', () => {
  it("records an ad-hoc Turn's note as its Session's, with the commit state of its operation", async () => {
    const { workflow, noteCommit } = broker();

    expect(
      await workflow.addNote(
        binding(deriveAgentScope({ kind: 'ad-hoc', specId: 'S1' })),
        NOTE_ID,
        input,
      ),
    ).toEqual({
      noteId: NOTE_ID,
      kind: 'recorded',
      commit: { state: 'pending', reason: 'settling' },
    });
    expect(vi.mocked(addAgentNote).mock.calls[0]![1]).toEqual({
      turn: { kind: 'session', specId: 'S1', sessionId: 'session-1', actor },
      noteId: NOTE_ID,
      input,
    });
    expect(noteCommit).toHaveBeenCalledWith('S1', NOTE_ID);
  });

  it("records an attempt's note as the attempt's, unchanged and without a commit state", async () => {
    const { workflow, noteCommit } = broker();
    const scope = deriveAgentScope({
      kind: 'attempt',
      specId: 'S1',
      taskId: 'api',
      attemptId: 'attempt-1',
      step: 'implement',
      attempt: 1,
      producesTasks: false,
      taskScopeEditable: false,
    });

    expect(await workflow.addNote(binding(scope), NOTE_ID, input)).toEqual({
      noteId: NOTE_ID,
      kind: 'recorded',
    });
    expect(vi.mocked(addAgentNote).mock.calls[0]![1]).toEqual({
      turn: {
        attemptId: 'attempt-1',
        subject: { kind: 'task', specId: 'S1', taskId: 'api' },
        sessionId: 'session-1',
        actor,
      },
      noteId: NOTE_ID,
      input,
    });
    expect(noteCommit).not.toHaveBeenCalled();
  });

  it('never makes a Session note of an attempt scope that names no attempt', async () => {
    const { workflow } = broker();
    const { attempt: _attempt, ...broken } = deriveAgentScope({
      kind: 'attempt',
      specId: 'S1',
      attemptId: 'attempt-1',
      step: 'implement',
      attempt: 1,
      producesTasks: false,
      taskScopeEditable: false,
    });

    await expect(workflow.addNote(binding(broken), NOTE_ID, input)).rejects.toThrow(
      'attempt scope',
    );
    expect(addAgentNote).not.toHaveBeenCalled();
  });
});

describe('the broker’s note changes (ADR 0032)', () => {
  const reject = { kind: 'reject', reason: 'Duplicate.' } as const;

  it("changes a note as the ad-hoc Turn's Session, with the commit state of its operation", async () => {
    const { workflow, noteCommit } = broker();

    expect(
      await workflow.changeNote(
        binding(deriveAgentScope({ kind: 'ad-hoc', specId: 'S1' })),
        EVENT_ID,
        NOTE_ID,
        reject,
      ),
    ).toEqual({
      noteId: NOTE_ID,
      eventId: EVENT_ID,
      kind: 'recorded',
      state,
      commit: { state: 'pending', reason: 'settling' },
    });
    expect(vi.mocked(changeAgentNote).mock.calls[0]![1]).toEqual({
      by: { kind: 'session', specId: 'S1', sessionId: 'session-1', actor },
      noteId: NOTE_ID,
      eventId: EVENT_ID,
      change: reject,
    });
    expect(noteCommit).toHaveBeenCalledWith('S1', EVENT_ID);
  });

  it("changes a note as the attempt's Turn, without a commit state (its attempt commit takes it)", async () => {
    const { workflow, noteCommit } = broker();
    const scope = deriveAgentScope({
      kind: 'attempt',
      specId: 'S1',
      taskId: 'api',
      attemptId: 'attempt-1',
      step: 'implement',
      attempt: 1,
      producesTasks: false,
      taskScopeEditable: false,
    });

    expect(await workflow.changeNote(binding(scope), EVENT_ID, NOTE_ID, reject)).toEqual({
      noteId: NOTE_ID,
      eventId: EVENT_ID,
      kind: 'recorded',
      state,
    });
    expect(vi.mocked(changeAgentNote).mock.calls[0]![1]).toMatchObject({
      by: { attemptId: 'attempt-1', subject: { kind: 'task', specId: 'S1', taskId: 'api' } },
    });
    expect(noteCommit).not.toHaveBeenCalled();
  });
});

describe('the broker’s finish proposal (#328)', () => {
  it("routes the agent's proposed work as its own, never as finish input", async () => {
    vi.mocked(proposeAgentFinishWithDocuments).mockResolvedValue({
      kind: 'recorded',
      proposal: { transition: 'blocked-by-specification' } as never,
      changes: { source: 'detected', paths: ['src/a.ts'], gitEnabled: true },
      notices: [],
      escalates: true,
      work: { proposed: 'set-aside', applies: 'set-aside' },
      documents: [],
    });
    const { workflow } = broker();
    const scope = deriveAgentScope({
      kind: 'attempt',
      specId: 'S1',
      taskId: 'api',
      attemptId: 'attempt-1',
      step: 'implement',
      attempt: 1,
      producesTasks: false,
      taskScopeEditable: false,
    });

    const result = await workflow.propose(binding(scope), {
      step: 'implement',
      attempt: 1,
      result: 'needs-spec-change',
      feedback: 'The contract is undecided.',
      work: 'set-aside',
    });
    expect(vi.mocked(proposeAgentFinishWithDocuments).mock.calls[0]![1]).toEqual({
      turn: {
        attemptId: 'attempt-1',
        invocationId: 'inv-1',
        actor,
        subject: { kind: 'task', specId: 'S1', taskId: 'api' },
        step: 'implement',
        attempt: 1,
      },
      input: { result: 'needs-spec-change', feedback: 'The contract is undecided.' },
      work: 'set-aside',
      documents: [],
    });
    expect(result).not.toHaveProperty('documents');
    expect(result).toMatchObject({
      escalates: true,
      work: { proposed: 'set-aside', applies: 'set-aside' },
    });
  });

  it('hands an artifact over as a document, read for the Session of the capability', async () => {
    vi.mocked(proposeAgentFinishWithDocuments).mockClear();
    vi.mocked(proposeAgentFinishWithDocuments).mockResolvedValue({
      kind: 'recorded',
      proposal: { transition: 'done' } as never,
      changes: { source: 'detected', paths: [], gitEnabled: true },
      notices: [],
      documents: [{ path: 'rules.md', type: 'note', outcome: 'created' }],
    });
    const { workflow, version } = broker();
    const scope = deriveAgentScope({
      kind: 'attempt',
      specId: 'S1',
      attemptId: 'attempt-1',
      step: 'rules',
      attempt: 1,
      producesTasks: false,
      taskScopeEditable: false,
    });
    const reference = `${NOTE_ID}@1=rules.md:note`;

    const result = await workflow.propose(binding(scope), {
      step: 'rules',
      attempt: 1,
      artifacts: [reference],
    });
    expect(version).toHaveBeenCalledWith('session-1', NOTE_ID, 1);
    expect(vi.mocked(proposeAgentFinishWithDocuments).mock.calls[0]![1]).toMatchObject({
      input: { artifacts: [reference] },
      documents: [{ reference, origin: { ref: `artifact:${NOTE_ID}@1`, sessionId: 'session-0' } }],
    });
    expect(result.documents).toEqual([
      {
        path: 'rules.md',
        type: 'note',
        outcome: 'created',
        artifact: { title: 'Rules', version: 1 },
      },
    ]);
  });
});

it("creates an ad-hoc Turn's draft Task as its Session's (ADR 0042)", async () => {
  vi.mocked(createTask).mockResolvedValue({
    task: { taskId: 'api' },
    revision: 'r1',
  } as never);
  const { workflow } = broker();
  const draft = {
    specId: 'S1',
    taskId: 'api',
    title: 'API',
    type: 'implementation',
    document: '# API',
  };

  expect(
    await workflow.createTask(binding(deriveAgentScope({ kind: 'ad-hoc', specId: 'S1' })), draft),
  ).toEqual({ taskId: 'api', revision: 'r1' });
  expect(vi.mocked(createTask).mock.calls[0]![1]).toEqual({
    ...draft,
    actor,
    agentSession: { sessionId: 'session-1' },
  });
});
