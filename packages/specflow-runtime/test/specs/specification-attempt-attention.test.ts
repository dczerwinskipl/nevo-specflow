import { CurrentSpecsOverviewSchema } from '@nevo/specflow-contracts/specs/overview';
import { WorkspaceAttentionSchema } from '@nevo/specflow-contracts/specs/workspace';
import { Value } from 'typebox/value';
import { describe, expect, it, vi } from 'vitest';

import type { RequestAuthorization } from '../../src/features/auth';
import type { CurrentSpecRecord } from '../../src/features/specs/overview/repository/model';
import { getCurrentOverview } from '../../src/features/specs/overview/current/get-overview';
import type { InspectionBasis } from '../../src/features/tasks/engine/projection';
import type { TaskEngine } from '../../src/features/tasks/engine/sources';
import {
  createEngineRowAttempts,
  createEngineWorkspaceTasks,
} from '../../src/features/tasks/workspace/engine-contribution';
import type { AgentTurnActivity } from '../../src/features/tasks/workspace/active-works';

const SPEC = 'spec-10';
const STARTED = '2026-12-02T14:09:58.884Z';

/** One Engine reading: the Specification's own run at Gather requirements, attempt 1 by an agent. */
function basis(): InspectionBasis {
  const run = {
    workflow: { id: 'standard' },
    definition: { steps: [{ id: 'requirements', title: 'Gather requirements' }] },
    position: { state: 'active', step: 'requirements', attempt: 1 },
    attempts: [
      {
        step: 'requirements',
        attempt: 1,
        startedAt: STARTED,
        actor: { class: 'agent', details: { provider: 'claude', sessionId: 'session-10' } },
      },
    ],
    returns: [],
  };
  const inspection = {
    specId: SPEC,
    specification: { record: { specId: SPEC, archetype: 'feature', taskTypes: {}, run } },
    tasks: [],
    brokenTasks: [],
    attention: [],
  };

  return {
    projectId: 'project',
    workspaceId: 'workspace',
    specificationTitle: 'Limit probe 2',
    catalogue: {
      workflow: () => undefined,
      taskType: () => undefined,
    },
    inspection,
    reading: {
      inspection,
      facts: new Map(),
      broken: [],
      progress: { completed: 0, total: 0, cancelled: 0, ended: 0, onHold: 0 },
      preparation: 'empty',
    },
  } as unknown as InspectionBasis;
}

vi.mock('../../src/features/tasks/engine/sources', async (original) => ({
  ...(await original<typeof import('../../src/features/tasks/engine/sources')>()),
  inspectSpecification: () => Promise.resolve(basis()),
}));

const everyone = {
  can: () => true,
  filterByCapability: <T>(items: readonly T[]) => [...items],
} as unknown as RequestAuthorization;

/** The list row of the same Specification, as the overview repository reads it. */
const row: CurrentSpecRecord = {
  id: SPEC,
  title: 'Limit probe 2',
  updatedAt: STARTED,
  progress: { completed: 0, total: 0 },
  workflow: {
    kind: 'step',
    state: 'active',
    step: { title: 'Gather requirements', position: 1, count: 7 },
    attempt: {
      number: 1,
      startedAt: STARTED,
      actor: { class: 'agent', details: { provider: 'claude' } },
    },
  },
  signals: [],
  currentExecutions: [],
};

async function overviewAndRow(turn: AgentTurnActivity | undefined) {
  const source = {} as TaskEngine;
  const agentTurns = (subject: { kind: string }) =>
    Promise.resolve(subject.kind === 'specification' ? turn : undefined);
  const { section } = await createEngineWorkspaceTasks(source, agentTurns)(SPEC);
  const list = await getCurrentOverview({
    authorization: everyone,
    repository: {
      readCurrent: () => Promise.resolve({ revision: 'r', items: [row] }),
      readArchive: () => Promise.resolve({ revision: 'r', items: [] }),
    },
    sections: ['requires-attention', 'in-progress', 'not-started', 'ended'],
    rowAttention: { attempts: createEngineRowAttempts(source, agentTurns) },
  });
  expect(Value.Check(CurrentSpecsOverviewSchema, list)).toBe(true);

  return {
    overview: section.state === 'available' ? section.data.attention : [],
    row: list.items[0]!,
  };
}

describe("the Specification's own agent attempt", () => {
  it('needs the owner on its Overview and its list row alike once a hard kill ended its Turn', async () => {
    const { overview, row: listed } = await overviewAndRow({
      step: 'requirements',
      attempt: 1,
      turn: 'ended',
      startedAt: '2026-12-02T14:09:59.308Z',
      endedAt: '2026-12-02T14:18:18.705Z',
    });

    expect(overview).toHaveLength(1);
    expect(Value.Check(WorkspaceAttentionSchema, overview[0])).toBe(true);
    expect(overview[0]).toMatchObject({
      kind: 'specification',
      targetId: SPEC,
      code: 'attempt-interrupted',
      stepTitle: 'Gather requirements',
    });
    expect(listed).toMatchObject({
      classification: { section: 'requires-attention', count: 1 },
      attention: { first: overview[0] },
    });
  });

  it('adds nothing to either while its Turn runs, or for a Turn of another step', async () => {
    for (const turn of [
      { step: 'requirements', attempt: 1, turn: 'working', startedAt: STARTED } as const,
      // A reading of the next step's attempt 1 (a step A -> B race) is not this attempt's.
      { step: 'write', attempt: 1, turn: 'ended', startedAt: STARTED } as const,
    ]) {
      const { overview, row: listed } = await overviewAndRow(turn);
      expect(overview).toEqual([]);
      expect(listed.classification).toEqual({ section: 'in-progress' });
    }
  });
});
