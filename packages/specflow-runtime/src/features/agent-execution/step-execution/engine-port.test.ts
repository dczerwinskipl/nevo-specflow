import { describe, expect, it, vi } from 'vitest';

import {
  deriveAgentScope,
  type AgentAttemptDependencies,
  type StepContext,
} from '@nevo/specflow-engine';

import { composeAgentBrief, renderBriefSections } from '../brief/render';
import { interruptedTurnEnding, renderCurrentAgentBrief } from './engine-port';

/** The Engine reads `workflow brief` composes, stubbed: the brief's own rendering is what is tested. */
const engine = vi.hoisted(() => ({
  active: undefined as { attemptId: string } | undefined,
  contextChanged: false,
  previousAttempt: undefined as object | undefined,
}));
const scope = deriveAgentScope({
  kind: 'attempt',
  specId: 'spec-1',
  attemptId: 'attempt-1',
  step: 'draft',
  attempt: 2,
  producesTasks: false,
  taskScopeEditable: false,
});
const context = {
  workflow: { id: 'w', version: 1 },
  attempt: 2,
  subject: { specId: 'spec-1' },
  step: { id: 'draft', title: 'Draft', kind: 'work', purpose: 'Write it.' },
  finish: { transitions: [] },
  agent: { documents: [], documentTypes: [] },
} as unknown as StepContext;

vi.mock('@nevo/specflow-engine', async (original) => ({
  ...(await original<typeof import('@nevo/specflow-engine')>()),
  activeAgentAttempt: () => Promise.resolve(engine.active),
  agentAttemptScope: () => Promise.resolve({ scope }),
  readCurrentAgentTurnContext: () =>
    Promise.resolve({
      context: {
        ...context,
        ...(engine.previousAttempt ? { previousAttempt: engine.previousAttempt } : {}),
      },
      contextChanged: engine.contextChanged,
    }),
}));

const attempts = {
  workflow: {},
  journal: {
    read: () => Promise.resolve({ turns: [{ invocationId: 'turn-1', turnId: 'turn-1' }] }),
  },
} as unknown as AgentAttemptDependencies;
const subject = { kind: 'specification', specId: 'spec-1' } as const;

describe('workflow brief (renderCurrentAgentBrief)', () => {
  it('(k) prints the full brief, every section, as a fresh Session gets it', async () => {
    engine.active = { attemptId: 'attempt-1' };
    engine.contextChanged = false;
    const { brief, contextChanged } = await renderCurrentAgentBrief(attempts, subject, 'AGENTS.md');
    const full = composeAgentBrief({ context, scope, repositoryInstructions: 'AGENTS.md' });

    expect(contextChanged).toBe(false);
    expect(brief.sections).toEqual(full);
    expect(brief.text).toBe(renderBriefSections(full));
  });

  it('renders the current brief when the Task context changed since the Turn started', async () => {
    engine.active = { attemptId: 'attempt-1' };
    engine.contextChanged = true;

    await expect(renderCurrentAgentBrief(attempts, subject)).resolves.toMatchObject({
      contextChanged: true,
    });
  });

  it('names the Turns that wrote the previous attempt, unless its work was secured since', async () => {
    engine.active = { attemptId: 'attempt-1' };
    const turnsFor = async (
      commit: NonNullable<NonNullable<StepContext['previousAttempt']>['commit']>,
    ) => {
      engine.previousAttempt = {
        step: 'draft',
        attempt: 1,
        actor: { class: 'agent', details: {} },
        startedAt: '2026-12-01T10:00:00.000Z',
        agentAttemptId: 'attempt-0',
        transition: 'done',
        artifacts: [],
        commit,
      };
      const { brief } = await renderCurrentAgentBrief(attempts, subject);
      engine.previousAttempt = undefined;

      return brief.previousAttemptTurnIds;
    };

    const committed = { state: 'committed', sha: 'a'.repeat(40) } as const;

    expect(await turnsFor({ state: 'none' })).toEqual(['turn-1']);
    // Its agent does not know what happened to the work after its finish.
    expect(await turnsFor({ ...committed, secured: 'discard' })).toBeUndefined();
    expect((await renderCurrentAgentBrief(attempts, subject)).brief).not.toHaveProperty(
      'previousAttemptTurnIds',
    );
  });

  it('refuses without an active agent attempt', async () => {
    engine.active = undefined;

    await expect(renderCurrentAgentBrief(attempts, subject)).rejects.toMatchObject({
      code: 'WORKFLOW_POSITION_INVALID',
    });
  });
});

describe('the end of the interrupted attempt’s last Turn (continuation brief)', () => {
  const journal = (proposalInvocation: string) => ({
    actor: { details: { sessionId: 'session-a' } },
    turns: [
      { invocationId: 'inv-1', turnId: 'turn-1' },
      { invocationId: 'inv-2', turnId: 'turn-2' },
    ],
    proposal: { invocationId: proposalInvocation, state: 'refused' },
  });
  const endOf = (proposalInvocation: string) =>
    interruptedTurnEnding(
      {
        journal: { read: () => Promise.resolve(journal(proposalInvocation)) },
      } as unknown as AgentAttemptDependencies,
      {
        interrupted: { total: 1, attempts: [{ agentAttemptId: 'att-1' }] },
      } as unknown as StepContext,
      (sessionId, turnId) =>
        Promise.resolve(
          sessionId === 'session-a' && turnId === 'turn-2'
            ? { session: true, ending: { outcome: 'completed' as const } }
            : undefined,
        ),
    );

  it('is no-result when only an earlier Turn proposed, and nothing to explain when the last one did', async () => {
    expect(await endOf('inv-1')).toEqual({ end: { cause: 'no-result' } });
    expect(await endOf('inv-2')).toEqual({});
  });
});
