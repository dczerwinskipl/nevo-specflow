// The chain `workflow previous` may read (ADR 0036): derived from the run records of the Turn's own
// attempt and the predecessors' journals, refused for an independent archetype.
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { AttemptRecord, WorkflowRun } from '../../state/model';

const loadSubject = vi.fn();
const findStep = vi.fn();

vi.mock('../../operations/loaded-execution', () => ({
  loadSubject: (...args: unknown[]) => loadSubject(...args) as unknown,
}));
vi.mock('@nevo/workflow', async (original) => ({
  ...(await original<typeof import('@nevo/workflow')>()),
  findStep: (...args: unknown[]) => findStep(...args) as unknown,
}));

const { agentPreviousChain } = await import('./previous');

const agentActor = (provider: string, sessionId: string) => ({
  class: 'agent' as const,
  details: { provider, model: 'm', sessionId },
});

/** The step's attempts in order; each agent attempt records the journal id `A<n>`. */
function run(outcomes: readonly (AttemptRecord['outcome'] | 'active')[]): WorkflowRun {
  return {
    workflow: { id: 'wf', version: 1, revision: 'r' },
    position: { state: 'active', step: 'implement', attempt: outcomes.length },
    attempts: outcomes.map((outcome, index) => ({
      step: 'implement',
      attempt: index + 1,
      sequence: index + 1,
      startedAt: 't',
      ...(outcome === 'active' ? {} : { endedAt: `t${String(index + 1)}`, outcome }),
      actor: agentActor('codex', `s${String(index + 1)}`),
      hostData: { kind: 'agent-attempt', attemptId: `A${String(index + 1)}`, workspaceId: 'w' },
    })) as AttemptRecord[],
    returns: [],
  } as unknown as WorkflowRun;
}

const journal = (attempt: number, turns: readonly string[]) => ({
  operationId: `A${String(attempt)}`,
  subject: { kind: 'specification', specId: 'S1' },
  step: 'implement',
  attempt,
  actor: agentActor(attempt === 1 ? 'claude' : 'codex', `s${String(attempt)}`),
  turns: turns.map((turnId) => ({ invocationId: `i-${turnId}`, turnId, boundAt: 't' })),
});

function dependencies(
  records: WorkflowRun,
  journals: Record<string, ReturnType<typeof journal>>,
  archetype?: { id: string; sessionPolicy?: 'own' | 'fresh' },
) {
  loadSubject.mockReturnValue({ definition: {}, run: records });
  findStep.mockReturnValue({
    kind: 'work',
    id: 'implement',
    annotations: archetype ? { archetype: archetype.id } : {},
  });

  return {
    journal: { read: (id: string) => Promise.resolve(journals[id]) },
    workflow: {
      catalogue: {
        workflow: () => undefined,
        archetype: (id: string) => (archetype?.id === id ? archetype : undefined),
      },
      store: { read: () => Promise.resolve({}) },
    },
  } as unknown as Parameters<typeof agentPreviousChain>[0];
}

const interrupted = { kind: 'interrupted' } as const;

beforeEach(() => {
  loadSubject.mockReset();
  findStep.mockReset();
});

describe('agentPreviousChain', () => {
  it("names the interrupted attempts just before the Turn's attempt, newest first, with only their own Turns", async () => {
    const chain = await agentPreviousChain(
      dependencies(run([interrupted, interrupted, 'active']), {
        A1: journal(1, ['t1a', 't1b']),
        A2: journal(2, ['t2a']),
        A3: journal(3, ['t3a']),
      }),
      'A3',
    );

    expect(chain).toEqual({
      admitted: true,
      total: 2,
      attempts: [
        {
          agentAttemptId: 'A2',
          step: 'implement',
          attempt: 2,
          provider: 'codex',
          model: 'm',
          sessionId: 's2',
          turnIds: ['t2a'],
        },
        {
          agentAttemptId: 'A1',
          step: 'implement',
          attempt: 1,
          provider: 'claude',
          model: 'm',
          sessionId: 's1',
          turnIds: ['t1a', 't1b'],
        },
      ],
    });
  });

  it('keeps at most three predecessors and counts the rest', async () => {
    const chain = await agentPreviousChain(
      dependencies(run([interrupted, interrupted, interrupted, interrupted, 'active']), {
        A1: journal(1, ['t1']),
        A2: journal(2, ['t2']),
        A3: journal(3, ['t3']),
        A4: journal(4, ['t4']),
        A5: journal(5, ['t5']),
      }),
      'A5',
    );

    expect(chain.admitted && chain.attempts.map((entry) => entry.agentAttemptId)).toEqual([
      'A4',
      'A3',
      'A2',
    ]);
    expect(chain.admitted && chain.total).toBe(4);
  });

  it('refuses an attempt that continues no interrupted attempt (a finished one before it breaks the chain)', async () => {
    const chain = await agentPreviousChain(
      dependencies(
        run([interrupted, { kind: 'transition', transition: 'done', artifacts: [] }, 'active']),
        { A1: journal(1, ['t1']), A2: journal(2, ['t2']), A3: journal(3, ['t3']) },
      ),
      'A3',
    );

    expect(chain).toMatchObject({ admitted: false, reason: 'no-predecessor' });
  });

  it.each(['own', 'fresh'] as const)(
    'refuses an archetype with sessionPolicy %s: an independent step never reads its predecessor',
    async (sessionPolicy) => {
      const chain = await agentPreviousChain(
        dependencies(
          run([interrupted, 'active']),
          { A1: journal(1, ['t1']), A2: journal(2, ['t2']) },
          { id: 'reviewer', sessionPolicy },
        ),
        'A2',
      );

      expect(chain).toMatchObject({ admitted: false, reason: 'independent' });
    },
  );

  it('admits an archetype that continues other work (sessionPolicy any)', async () => {
    const chain = await agentPreviousChain(
      dependencies(
        run([interrupted, 'active']),
        { A1: journal(1, ['t1']), A2: journal(2, ['t2']) },
        { id: 'implementer' },
      ),
      'A2',
    );

    expect(chain.admitted).toBe(true);
  });

  it('refuses an archetype the catalogue no longer has (it is not trusted to continue other work)', async () => {
    const deps = dependencies(run([interrupted, 'active']), {
      A1: journal(1, ['t1']),
      A2: journal(2, ['t2']),
    });
    findStep.mockReturnValue({ kind: 'work', id: 'implement', annotations: { archetype: 'gone' } });

    expect(await agentPreviousChain(deps, 'A2')).toMatchObject({
      admitted: false,
      reason: 'independent',
    });
  });

  it('refuses a Turn whose attempt has no journal', async () => {
    const chain = await agentPreviousChain(dependencies(run(['active']), {}), 'A1');

    expect(chain).toMatchObject({ admitted: false, reason: 'no-attempt' });
  });
});
