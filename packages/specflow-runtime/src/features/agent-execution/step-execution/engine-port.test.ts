import { describe, expect, it, vi } from 'vitest';

import {
  deriveAgentScope,
  type AgentAttemptDependencies,
  type StepContext,
} from '@nevo/specflow-engine';

import { SessionError } from '../../sessions';
import { composeAgentBrief, renderBriefSections } from '../brief/render';
import {
  createAgentStepEngine,
  interruptedTurnEnding,
  renderCurrentAgentBrief,
} from './engine-port';

/** The Engine reads `workflow brief` composes, stubbed: the brief's own rendering is what is tested. */
const engine = vi.hoisted(() => ({
  active: undefined as { attemptId: string } | undefined,
  contextChanged: false,
  previousAttempt: undefined as object | undefined,
  claims: [] as object[],
  actor: { details: { provider: 'controlled', archetype: undefined as string | undefined } },
  /** The scope of the attempt when it is not the Specification's. */
  taskScope: undefined as object | undefined,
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
  listUnsettledWorkspaceExecutions: () => Promise.resolve({ items: engine.claims }),
  holdsCheckout: () => true,
  resolveSpecificationForRead: () =>
    Promise.resolve({ status: 'available', specification: { title: 'Spec' } }),
  readExecutionSnapshotForRead: () =>
    Promise.resolve({
      manifests: [],
      runs: [
        {
          value: {
            taskId: 'api',
            run: {
              attempts: [{ hostData: { kind: 'agent-attempt', attemptId: 'attempt-1' } }],
            },
          },
        },
      ],
    }),
  agentAttemptScope: () =>
    Promise.resolve({ scope: engine.taskScope ?? scope, journal: { actor: engine.actor } }),
  readCurrentAgentTurnContext: () =>
    Promise.resolve({
      context: {
        ...context,
        ...(engine.previousAttempt ? { previousAttempt: engine.previousAttempt } : {}),
      },
      contextChanged: engine.contextChanged,
    }),
}));

const catalogue = {
  archetype: (id: string) =>
    ({ reader: { id }, writer: { id, webAccess: false } })[id as 'reader' | 'writer'],
};
const attempts = {
  workflow: { catalogue },
  journal: {
    read: () => Promise.resolve({ turns: [{ invocationId: 'turn-1', turnId: 'turn-1' }] }),
  },
} as unknown as AgentAttemptDependencies;
const subject = { kind: 'specification', specId: 'spec-1' } as const;

describe('workflow brief (renderCurrentAgentBrief)', () => {
  it('(k) prints the full brief, every section, as a fresh Session gets it', async () => {
    engine.active = { attemptId: 'attempt-1' };
    engine.contextChanged = false;
    const { brief, contextChanged } = await renderCurrentAgentBrief(attempts, subject, {
      agentInstructions: 'AGENTS.md',
      webEnabled: false,
    });
    const full = composeAgentBrief({ context, scope, repositoryInstructions: 'AGENTS.md' });

    expect(contextChanged).toBe(false);
    expect(brief.sections).toEqual(full);
    expect(brief.text).toBe(renderBriefSections(full));
  });

  it.each([
    ['claude', 'reader', true, 'Searching the web and reading public web pages'],
    ['codex', 'reader', true, 'Searching the web and reading public web pages'],
    ['antigravity', 'reader', true, 'You cannot open web pages.'],
    // Off for the project, for the role, and for a role that has no definition any more.
    ['claude', 'reader', false, undefined],
    ['claude', 'writer', true, undefined],
    ['claude', 'lost', true, undefined],
    ['another', 'reader', true, undefined],
  ])(
    'says what %s in the role %s has of the web (project: %s)',
    async (provider, archetype, webEnabled, line) => {
      engine.active = { attemptId: 'attempt-1' };
      engine.contextChanged = false;
      engine.actor = { details: { provider, archetype } };
      const { brief } = await renderCurrentAgentBrief(attempts, subject, { webEnabled });
      const lines = brief.sections.find(({ id }) => id === 'operations-syntax')!.lines;
      const said = lines.filter((text) => text.startsWith('- Searching the web'));
      expect(said).toHaveLength(line === undefined ? 0 : 1);
      expect(said.join('')).toContain(line ?? '');
      expect(lines.join('').includes('fetch_image')).toBe(line !== undefined);
    },
  );

  it('asks the owner unless automation runs this very Task', async () => {
    engine.active = { attemptId: 'attempt-1' };
    engine.contextChanged = false;
    engine.taskScope = deriveAgentScope({
      kind: 'attempt',
      specId: 'spec-1',
      taskId: 'T1',
      attemptId: 'attempt-1',
      step: 'draft',
      attempt: 2,
      producesTasks: false,
      taskScopeEditable: false,
    });
    const routing = async (automation: object) => {
      const { brief } = await renderCurrentAgentBrief(
        {
          ...attempts,
          workflow: { catalogue, decisionAutomation: () => Promise.resolve(automation) },
        } as unknown as AgentAttemptDependencies,
        subject,
      );

      return brief.sections.find((section) => section.id === 'routing')!.lines.join('\n');
    };

    const asks = 'Ask in the Session now';

    await expect(routing({ state: 'on', tasks: ['T1'] })).resolves.not.toContain(asks);
    await expect(routing({ state: 'on', tasks: ['T2'] })).resolves.toContain(asks);
    await expect(routing({ state: 'paused', tasks: ['T1'] })).resolves.toContain(asks);
    engine.taskScope = undefined;
    // A step of the Specification is never one of its Tasks.
    await expect(routing({ state: 'on', tasks: ['T1'] })).resolves.toContain(asks);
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

describe('whether the outcome of an agent is known', () => {
  const task = { kind: 'task', specId: 'spec-1', taskId: 'api' } as const;
  /** What the pages of the attempt, of the others and a start say of one claim. */
  async function told(given: {
    phase?: 'admitted' | 'dispatched' | 'unknown';
    /** `none`: a Session's own Turn, without an attempt. */
    journal: boolean | 'none';
    session: 'gone' | 'running' | 'unknown';
    /** The read of the Session store that fails. */
    failing?: 'turnEnding' | 'snapshot';
  }) {
    engine.active = { attemptId: 'attempt-1' };
    engine.claims = [
      {
        phase: given.phase ?? 'dispatched',
        intent: {
          ownerId: 'session-a',
          ...(given.journal === 'none' ? {} : { attempt: { attemptId: 'attempt-1' } }),
        },
      },
    ];
    const port = createAgentStepEngine({
      engine: {} as never,
      openWorkflow: () => Promise.resolve({} as never),
      openAttempts: () =>
        Promise.resolve({
          workflow: { catalogue },
          journal: {
            read: () =>
              Promise.resolve(
                given.journal === true
                  ? { subject: task, actor: { details: { sessionId: 'session-a' } } }
                  : undefined,
              ),
          },
        } as unknown as AgentAttemptDependencies),
      applySavedAnswers: () => Promise.resolve(),
      sessions: () => ({
        turnEnding: () =>
          given.failing === 'turnEnding'
            ? Promise.reject(new SessionError('SESSION_STORE_UNAVAILABLE', 'closed'))
            : Promise.resolve({ session: given.session !== 'gone' }),
        snapshot: () =>
          given.failing === 'snapshot'
            ? Promise.reject(new SessionError('SESSION_STORE_BUSY', 'busy'))
            : given.session === 'gone'
              ? Promise.reject(new Error('no such Session'))
              : Promise.resolve({ activeTurn: { state: given.session } }),
      }),
    });

    return {
      attempt: (await port.unrecordedAttempt(task))?.claim?.phase,
      hold: (await port.checkoutHold('workspace', 'spec-1'))?.kind,
      start: (await port.busyWriter('workspace'))?.detail.startsWith('SpecFlow cannot tell'),
    };
  }

  const unknown = { hold: 'agent-outcome-unknown', start: true };
  const working = { hold: 'agent-working', start: false };

  it.each([
    ['admitted', 'gone', { attempt: 'unknown', ...unknown }],
    ['dispatched', 'gone', { attempt: 'unknown', ...unknown }],
    ['dispatched', 'unknown', { attempt: 'unknown', ...unknown }],
    ['unknown', 'running', { attempt: 'unknown', ...unknown }],
    ['dispatched', 'running', { attempt: 'working', ...working }],
  ] as const)(
    'is told alike everywhere without a journal: claim %s, Session %s',
    async (phase, session, expected) => {
      expect(await told({ phase, session, journal: false })).toEqual(expected);
    },
  );

  it.each([
    ['running', working],
    // Before its Session exists.
    ['gone', working],
    // Left behind by a Runtime that stopped.
    ['unknown', unknown],
  ] as const)('is told by the Session with a journal: %s', async (session, expected) => {
    expect(await told({ session, journal: true })).toEqual({ attempt: undefined, ...expected });
  });

  it.each([
    ['running', working],
    ['unknown', unknown],
  ] as const)('is told by the Session for its own Turn: %s', async (session, expected) => {
    expect(await told({ session, journal: 'none' })).toMatchObject(expected);
  });

  it.each([
    ['turnEnding', 'dispatched', { attempt: 'working', ...working }],
    ['snapshot', 'dispatched', { attempt: 'working', ...working }],
    ['turnEnding', 'unknown', { attempt: 'unknown', ...unknown }],
    ['snapshot', 'unknown', { attempt: 'unknown', ...unknown }],
  ] as const)(
    'is left to the claim when %s of the Session fails: claim %s',
    async (failing, phase, expected) => {
      expect(await told({ failing, phase, session: 'unknown', journal: false })).toEqual(expected);
    },
  );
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
