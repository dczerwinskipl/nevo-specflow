import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  addAgentNote,
  deriveAgentScope,
  type AgentAttemptDependencies,
  type WorkflowDependencies,
} from '@nevo/specflow-engine';

import type { CapabilityBinding } from '../capability/registry';
import { createEngineBrokerWorkflow } from './workflow';

vi.mock('@nevo/specflow-engine', async (original) => ({
  ...(await original<typeof import('@nevo/specflow-engine')>()),
  addAgentNote: vi.fn(),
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
  const workflow = createEngineBrokerWorkflow({
    workflow: () => Promise.resolve({} as WorkflowDependencies),
    attempts: () => Promise.resolve({} as AgentAttemptDependencies),
    noteCommit,
  });

  return { workflow, noteCommit };
}

beforeEach(() => {
  vi.mocked(addAgentNote).mockImplementation((_dependencies, request) =>
    Promise.resolve({ kind: 'recorded', note: { id: request.noteId } as never }),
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
    });

    await expect(workflow.addNote(binding(broken), NOTE_ID, input)).rejects.toThrow(
      'attempt scope',
    );
    expect(addAgentNote).not.toHaveBeenCalled();
  });
});
