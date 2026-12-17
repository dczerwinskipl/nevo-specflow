import { Value } from 'typebox/value';
import { describe, expect, it } from 'vitest';
import { RecentResultsSchema, SpecificationWorkspaceResponseSchema } from './index';

function workspace() {
  return {
    revision: '1',
    workspaceId: '0b8f1c1e-0a11-4c6e-9a01-000000000001',
    specification: {
      id: 'spec-1',
      title: 'Specification',
      summary: '',
      preparationState: 'prepared',
      attention: [],
    },
    sections: {
      tasks: {
        state: 'available',
        data: {
          groups: [],
          completed: 0,
          total: 0,
          attention: [],
          overview: { rows: [], compact: [] },
          activeWorks: [],
          recentResults: { items: [], hasMore: false },
        },
      },
      documents: { state: 'unavailable', reason: 'not_implemented' },
      sessions: { state: 'available', data: { items: [], attention: [] } },
      activity: { state: 'available', data: { items: [] } },
      repository: { state: 'available', data: { attention: [] } },
      changes: { state: 'unavailable', reason: 'not_implemented' },
    },
    actions: { startSession: { available: false } },
  };
}

describe('Specification Workspace identity', () => {
  it('carries the Specification key when it has one, and stays valid without it', () => {
    const response = workspace();
    const keyed = { ...response, specification: { ...response.specification, key: 'nevo-2' } };

    expect(Value.Check(SpecificationWorkspaceResponseSchema, keyed)).toBe(true);
    expect(Value.Check(SpecificationWorkspaceResponseSchema, response)).toBe(true);
    expect(
      Value.Check(SpecificationWorkspaceResponseSchema, {
        ...response,
        specification: { ...response.specification, key: 2 },
      }),
    ).toBe(false);
  });
});

describe('Specification Workspace checkout', () => {
  it('describes a registered checkout apart from the repository projection, and stays valid without one', () => {
    const response = workspace();
    const notProjected = {
      ...response,
      sections: {
        ...response.sections,
        repository: { state: 'unavailable', reason: 'not_implemented' },
      },
    };
    for (const checkout of [
      { kind: 'primary' },
      { kind: 'primary', integrationBranch: { branch: 'develop', source: 'configured' } },
      {
        kind: 'linked',
        createdBranch: 'spec/nevo-2',
        integrationBranch: { branch: 'release', source: 'pinned' },
      },
    ]) {
      expect(Value.Check(SpecificationWorkspaceResponseSchema, { ...notProjected, checkout })).toBe(
        true,
      );
    }

    expect(Value.Check(SpecificationWorkspaceResponseSchema, notProjected)).toBe(true);
    for (const invalid of [
      { kind: 'remote' },
      // Registration facts only: no field claims the current branch.
      { kind: 'linked', branch: 'spec/nevo-2' },
      { kind: 'linked', createdBranch: '' },
      { kind: 'primary', integrationBranch: { branch: 'develop', source: 'guessed' } },
    ]) {
      expect(
        Value.Check(SpecificationWorkspaceResponseSchema, { ...notProjected, checkout: invalid }),
      ).toBe(false);
    }
  });
});

describe('Specification Workspace Attention contract', () => {
  it('requires a complete Attention array even when an available source has no items', () => {
    const response = workspace();
    expect(Value.Check(SpecificationWorkspaceResponseSchema, response)).toBe(true);

    for (const feature of ['tasks', 'sessions', 'repository'] as const) {
      const section = response.sections[feature];
      const data: Record<string, unknown> = { ...section.data };
      delete data.attention;
      const invalid = {
        ...response,
        sections: {
          ...response.sections,
          [feature]: { state: 'available', data },
        },
      };
      expect(Value.Check(SpecificationWorkspaceResponseSchema, invalid)).toBe(false);
    }
  });

  it('represents unsupported, temporarily unavailable and forbidden sources explicitly', () => {
    const response = workspace();
    for (const section of [
      { state: 'unavailable', reason: 'source_unavailable' },
      { state: 'unavailable', reason: 'not_implemented' },
      { state: 'forbidden' },
    ]) {
      const projection = {
        ...response,
        sections: { ...response.sections, sessions: section },
      };
      expect(Value.Check(SpecificationWorkspaceResponseSchema, projection)).toBe(true);
    }
  });

  it('requires the provider, update and last activity time of a Session row', () => {
    const response = workspace();
    const row = {
      id: '00000000-0000-4000-8000-000000000001',
      taskIds: [],
      status: 'quiet',
      providerId: 'claude',
    };
    const check = (item: object) =>
      Value.Check(SpecificationWorkspaceResponseSchema, {
        ...response,
        sections: {
          ...response.sections,
          sessions: { state: 'available', data: { items: [item], attention: [] } },
        },
      });
    const times = {
      updatedAt: '2026-11-08T00:00:00.000Z',
      lastActivityAt: '2026-11-08T00:00:00.000Z',
    };
    expect(check({ ...row, ...times })).toBe(true);
    expect(check(row)).toBe(false);
    expect(check({ ...row, updatedAt: times.updatedAt })).toBe(false);
    // Closed: no field outside the contract (no provider mode, no internal facts).
    expect(check({ ...row, ...times, mode: 'read-only' })).toBe(false);
    expect(
      check({
        id: '00000000-0000-4000-8000-000000000001',
        taskIds: [],
        status: 'quiet',
        updatedAt: 'x',
      }),
    ).toBe(false);
  });

  it('accepts an untitled Session and a bounded Sessions section with hasMore', () => {
    const response = workspace();
    const sessions = {
      state: 'available',
      data: {
        items: [
          {
            id: '00000000-0000-4000-8000-000000000001',
            taskIds: [],
            status: 'quiet',
            providerId: 'claude',
            updatedAt: '2026-11-08T00:00:00.000Z',
            lastActivityAt: '2026-11-08T00:00:00.000Z',
          },
          {
            id: '00000000-0000-4000-8000-000000000002',
            taskIds: [],
            status: 'authenticationRequired',
            providerId: 'claude',
            providerTitle: 'Claude',
            modelId: 'claude-opus-4-1',
            modelTitle: 'Opus 4.1',
            updatedAt: '2026-11-08T00:00:00.000Z',
            lastActivityAt: '2026-11-08T00:00:00.000Z',
          },
        ],
        hasMore: true,
        attention: [],
      },
    };
    expect(
      Value.Check(SpecificationWorkspaceResponseSchema, {
        ...response,
        sections: { ...response.sections, sessions },
      }),
    ).toBe(true);
  });
});

describe('Specification Workspace recent results', () => {
  const agentResult = {
    subject: { kind: 'task', taskId: 'api', taskTitle: 'API' },
    step: { id: 'implement', title: 'Implement' },
    attempt: 2,
    sequence: 5,
    at: '2026-12-01T12:00:00.000Z',
    transition: { id: 'done', label: 'Ready for review', result: 'pass' },
    target: { kind: 'step', step: { id: 'review', title: 'Review' } },
    actor: { provider: 'claude', model: 'claude-opus-5-5', effort: 'high' },
    sessionId: '00000000-0000-4000-8000-000000000001',
    hasFeedback: false,
  };
  const personResult = {
    subject: { kind: 'specification' },
    step: { id: 'review', title: 'review' },
    attempt: 1,
    sequence: 3,
    at: '2026-12-01T11:00:00.000Z',
    transition: { id: 'approved' },
    target: { kind: 'terminal', outcome: 'completed' },
    confirmation: {
      state: 'rejected',
      at: '2026-12-01T11:00:00.000Z',
      actor: { actorId: 'owner' },
    },
    actor: { actorId: 'owner' },
    hasFeedback: true,
  };

  it('is required in the tasks section and carries agent and person results', () => {
    const response = workspace();
    expect(
      Value.Check(SpecificationWorkspaceResponseSchema, {
        ...response,
        sections: {
          ...response.sections,
          tasks: {
            state: 'available',
            data: {
              ...response.sections.tasks.data,
              recentResults: { items: [agentResult, personResult], hasMore: true },
            },
          },
        },
      }),
    ).toBe(true);

    const { recentResults: _absent, ...without } = response.sections.tasks.data;
    expect(
      Value.Check(SpecificationWorkspaceResponseSchema, {
        ...response,
        sections: { ...response.sections, tasks: { state: 'available', data: without } },
      }),
    ).toBe(false);
  });

  it('is bounded to 10 items, closed, and always names the target', () => {
    const check = (value: unknown) => Value.Check(RecentResultsSchema, value);
    expect(check({ items: Array.from({ length: 10 }, () => agentResult), hasMore: true })).toBe(
      true,
    );
    expect(check({ items: Array.from({ length: 11 }, () => agentResult), hasMore: true })).toBe(
      false,
    );
    expect(check({ items: [{ ...agentResult, tone: 'success' }], hasMore: false })).toBe(false);
    const { target: _target, ...untargeted } = agentResult;
    expect(check({ items: [untargeted], hasMore: false })).toBe(false);
  });
});
