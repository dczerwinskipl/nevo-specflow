import { describe, expect, it, vi } from 'vitest';
import type { SessionsRuntime } from '../../sessions';
import {
  createSpecificationSessionInput,
  createWorkspaceSessionContribution,
  recommendSessions,
  sessionAttentionOf,
  WORKSPACE_SESSION_LIMIT,
  workspaceSessionStatus,
} from './contribution';

describe('workspace Session section policy', () => {
  it('maps Session readiness, and only readiness, to the row status', () => {
    expect(workspaceSessionStatus('busy')).toBe('active');
    expect(workspaceSessionStatus('requiresAttention')).toBe('attention');
    expect(workspaceSessionStatus('ready')).toBe('quiet');
    expect(workspaceSessionStatus('unavailable')).toBe('unavailable');
    expect(workspaceSessionStatus('unknown')).toBe('unknown');
    expect(workspaceSessionStatus('authenticationRequired')).toBe('authenticationRequired');
  });

  it('recommends attention, then active, then the most recently updated Session', () => {
    const at = (minute: number) => `2026-11-08T10:${String(minute).padStart(2, '0')}:00.000Z`;
    expect(
      recommendSessions([
        { id: 'quiet-new', status: 'quiet', updatedAt: at(50) },
        { id: 'active-old', status: 'active', updatedAt: at(1) },
        { id: 'attention-old', status: 'attention', updatedAt: at(2) },
        { id: 'quiet-old', status: 'quiet', updatedAt: at(3) },
        { id: 'attention-new', status: 'attention', updatedAt: at(40) },
        { id: 'unknown-newest', status: 'unknown', updatedAt: at(59) },
      ]),
    ).toEqual([
      'attention-new',
      'attention-old',
      'active-old',
      'unknown-newest',
      'quiet-new',
      'quiet-old',
    ]);
  });

  it('lifts each Session waiting for input into Requires attention, once, with its action', () => {
    expect(
      sessionAttentionOf([
        { id: 'waiting', title: 'Login flow', status: 'attention' },
        { id: 'working', status: 'active' },
        { id: 'untitled', status: 'attention' },
      ]),
    ).toEqual([
      {
        id: 'session-attention.waiting',
        kind: 'session',
        title: 'Login flow',
        reason: 'The session waits for your input.',
        targetId: 'waiting',
        priority: 'high',
        code: 'session-input',
        actor: 'owner',
        action: 'answer-session',
      },
      expect.objectContaining({ targetId: 'untitled', title: 'Session' }),
    ]);
  });

  it('lifts a Session waiting for input beyond the section rows, and keeps its identity', async () => {
    // 103 Sessions, newest first: one waiting among the rows, one beyond the 100 the section shows.
    const total = WORKSPACE_SESSION_LIMIT + 3;
    const rows = Array.from({ length: total }, (_, index) => {
      const seq = total - index;

      return {
        projectId: 'project',
        sessionId: `s-${String(seq)}`,
        specId: 'spec',
        createdSeq: seq,
        readiness: seq === total || seq === 2 ? 'requiresAttention' : 'ready',
        updatedAt: `2026-11-14T10:00:${String(seq % 60).padStart(2, '0')}.000Z`,
        // Activity in creation order here: both orders read the same.
        activityAt: `2026-11-14T10:${String(seq).padStart(4, '0')}`,
      };
    });
    const call = (request: {
      op: string;
      after?: { createdSeq: number };
      scanBudget?: number;
      sessionIds?: string[];
    }) => {
      if (request.op === 'list') {
        const after = request.after;
        const left = rows.filter((row) => after === undefined || row.createdSeq < after.createdSeq);

        return Promise.resolve({
          rows: left.slice(0, request.scanBudget),
          hasMore: left.length > request.scanBudget!,
        });
      }

      return Promise.resolve(
        request.sessionIds!.map((sessionId) => ({
          sessionId,
          title: `Title ${sessionId}`,
          providerId: 'fake',
          readiness: rows.find((row) => row.sessionId === sessionId)!.readiness,
          // An active Turn keeps the stored readiness without a provider catalogue.
          activeTurn: { turnId: 't' },
          createdAt: '2026-11-14T09:00:00.000Z',
          updatedAt: '2026-11-14T10:00:00.000Z',
        })),
      );
    };

    const sessions = {
      projectId: 'project',
      coordinator: { store: { call }, provider: () => undefined, usable: () => true },
    } as unknown as SessionsRuntime;
    const read = createWorkspaceSessionContribution({
      sessions,
      projectId: () => 'project',
      // Two agents that ended their Turn for the answer to a change of their Task.
      taskChangeWaits: () =>
        Promise.resolve(
          new Map([
            ['s-50', 'x'],
            ['s-1', 'x'],
          ]),
        ),
    });

    const result = await read('spec', { authz: { can: () => true } as never });

    expect(result.section).toMatchObject({ state: 'available', data: { hasMore: true } });
    const data = result.section.state === 'available' ? result.section.data : undefined;
    expect(data?.items).toHaveLength(WORKSPACE_SESSION_LIMIT);
    expect(data?.items[0]).toMatchObject({ id: `s-${String(total)}`, status: 'attention' });
    expect(data?.items.find((item) => item.id === 's-50')?.status).toBe('attention');
    expect(data?.attention.map((item) => item.targetId)).toEqual([
      `s-${String(total)}`,
      's-50',
      's-2',
      's-1',
    ]);
    expect(result.sessionIdentities?.map((identity) => identity.sessionId)).toContain('s-2');
  });

  it('orders the rows by activity and keeps the Session starts in creation order beyond 100', async () => {
    // 102 Sessions; activity runs against creation: the oldest Session is the most recently active.
    const total = WORKSPACE_SESSION_LIMIT + 2;
    const rows = Array.from({ length: total }, (_, index) => ({
      projectId: 'project',
      sessionId: `s-${String(index + 1)}`,
      specId: 'spec',
      createdSeq: index + 1,
      readiness: 'ready',
      updatedAt: '2026-12-11T09:00:00.000Z',
      activityAt: `2026-12-11T10:${String(total - index).padStart(4, '0')}`,
    }));
    const requests: { op: string; order?: string; sessionIds?: string[] }[] = [];
    const call = (request: {
      op: string;
      order?: 'created' | 'activity';
      scanBudget?: number;
      sessionIds?: string[];
    }) => {
      requests.push(request);
      if (request.op === 'list') {
        const sorted = [...rows].sort((a, b) =>
          request.order === 'activity'
            ? b.activityAt.localeCompare(a.activityAt) || b.createdSeq - a.createdSeq
            : b.createdSeq - a.createdSeq,
        );

        return Promise.resolve({
          rows: sorted.slice(0, request.scanBudget),
          hasMore: sorted.length > request.scanBudget!,
        });
      }

      return Promise.resolve(
        request.sessionIds!.map((sessionId) => ({
          sessionId,
          title: `Title ${sessionId}`,
          providerId: 'fake',
          readiness: 'ready',
          activeTurn: { turnId: 't' },
          createdAt: `created ${sessionId}`,
          updatedAt: '2026-12-11T09:00:00.000Z',
        })),
      );
    };

    const sessions = {
      projectId: 'project',
      coordinator: { store: { call }, provider: () => undefined, usable: () => true },
    } as unknown as SessionsRuntime;
    const read = createWorkspaceSessionContribution({ sessions, projectId: () => 'project' });

    const result = await read('spec', { authz: { can: () => true } as never });
    const data = result.section.state === 'available' ? result.section.data : undefined;

    // Rows: most recent activity first, so the 100 oldest by creation.
    expect(data?.items.slice(0, 2).map((item) => [item.id, item.lastActivityAt])).toEqual([
      ['s-1', rows[0]!.activityAt],
      ['s-2', rows[1]!.activityAt],
    ]);
    expect(data?.items.at(-1)?.id).toBe(`s-${String(WORKSPACE_SESSION_LIMIT)}`);
    // Session starts: the 100 newest by creation, newest first, including the two the rows do not
    // hold (decoded once, alone).
    expect(result.sessionStarts?.slice(0, 3)).toEqual([
      { sessionId: 's-102', title: 'Title s-102', createdAt: 'created s-102' },
      { sessionId: 's-101', title: 'Title s-101', createdAt: 'created s-101' },
      { sessionId: 's-100', title: 'Title s-100', createdAt: 'created s-100' },
    ]);
    expect(result.sessionStarts).toHaveLength(WORKSPACE_SESSION_LIMIT);
    expect(result.sessionStarts?.at(-1)?.sessionId).toBe('s-3');
    // The section, the waiting scan beyond it (also by activity), then the creation-order scan.
    expect(requests.filter((request) => request.op === 'list').map((r) => r.order)).toEqual([
      'activity',
      'activity',
      'created',
    ]);
    expect(requests.at(-1)?.sessionIds).toEqual(['s-102', 's-101']);
  });

  it('reads for the Specifications list the Sessions that wait for input, as the section does', async () => {
    const rows = [
      { sessionId: 'asking', readiness: 'requiresAttention' },
      { sessionId: 'working', readiness: 'busy' },
    ].map((row, index) => ({
      ...row,
      projectId: 'project',
      specId: 'spec',
      createdSeq: 2 - index,
      updatedAt: '2026-12-02T08:12:00.000Z',
      activityAt: '2026-12-02T08:12:00.000Z',
    }));
    const call = (request: { op: string; sessionIds?: string[] }) =>
      Promise.resolve(
        request.op === 'list'
          ? { rows, hasMore: false }
          : request.sessionIds!.map((sessionId) => ({
              sessionId,
              title: 'Gather requirements · attempt 1',
              providerId: 'fake',
              readiness: rows.find((row) => row.sessionId === sessionId)!.readiness,
              activeTurn: { turnId: 't' },
              createdAt: '2026-12-02T08:12:00.000Z',
              updatedAt: '2026-12-02T08:12:00.000Z',
            })),
      );
    const sessions = {
      coordinator: { store: { call }, provider: () => undefined },
    } as unknown as SessionsRuntime;

    const origins = vi.fn(() =>
      Promise.resolve(new Map([['asking', { step: 'gather', attempt: 1 } as never]])),
    );
    const agentSteps = { origins, title: () => 'Gather requirements · attempt 1' };
    expect(await createSpecificationSessionInput({ sessions, agentSteps })('spec')).toEqual({
      attention: [
        expect.objectContaining({
          kind: 'session',
          targetId: 'asking',
          code: 'session-input',
          title: 'Gather requirements · attempt 1',
        }),
      ],
      identities: [{ projectId: 'project', sessionId: 'asking', specId: 'spec' }],
    });
    expect(origins).toHaveBeenCalledTimes(1);
    // Nothing waits: the step origins (a workflow read) are never read.
    rows[0]!.readiness = 'ready';
    expect(
      (await createSpecificationSessionInput({ sessions, agentSteps })('spec'))?.attention,
    ).toEqual([]);
    expect(origins).toHaveBeenCalledTimes(1);
    // Its agent asks for a change of its Task: the Session waits, whatever its Turn does.
    const taskChangeWaits = () => Promise.resolve(new Map([['working', 'x']]));
    expect(
      (await createSpecificationSessionInput({ sessions, taskChangeWaits })('spec'))?.attention,
    ).toMatchObject([{ targetId: 'working', code: 'session-input' }]);
    // Sessions turned off: no reading, not an empty one.
    expect(
      await createSpecificationSessionInput({ sessions: {} as SessionsRuntime })('spec'),
    ).toBeUndefined();
  });

  it('titles the Sessions at read time when a title source is given, keeping the stored one otherwise', async () => {
    const summaries: Record<string, string | undefined> = {
      old: 'Agent step execution',
      untitled: undefined,
      renamed: 'My notes',
    };
    const rows = Object.keys(summaries).map((sessionId, index) => ({
      projectId: 'project',
      sessionId,
      specId: 'spec',
      createdSeq: 10 - index,
      readiness: 'ready',
      updatedAt: '2026-11-14T10:00:00.000Z',
      activityAt: '2026-11-14T10:00:00.000Z',
    }));
    const call = (request: { op: string; sessionIds?: string[] }) =>
      Promise.resolve(
        request.op === 'list'
          ? { rows, hasMore: false }
          : request.sessionIds!.map((sessionId) => ({
              sessionId,
              ...(summaries[sessionId] ? { title: summaries[sessionId] } : {}),
              providerId: 'fake',
              readiness: 'ready',
              activeTurn: { turnId: 't' },
              createdAt: '2026-11-14T09:00:00.000Z',
              updatedAt: '2026-11-14T10:00:00.000Z',
            })),
      );
    const sessions = {
      projectId: 'project',
      coordinator: { store: { call }, provider: () => undefined, usable: () => true },
    } as unknown as SessionsRuntime;
    const origins = new Map([
      ['old', { stepId: 'breakdown', stepTitle: 'Break the solution down', attempt: 1 }],
      [
        'untitled',
        {
          stepId: 'implement',
          stepTitle: 'Implement',
          attempt: 2,
          taskId: 'T-1',
          taskTitle: 'Login form',
        },
      ],
      ['renamed', { stepId: 'review', stepTitle: 'Review', attempt: 1 }],
    ]);
    const title = (stored: string | undefined, origin: { stepTitle: string; attempt: number }) =>
      stored === 'My notes' ? stored : `${origin.stepTitle} · attempt ${String(origin.attempt)}`;
    const read = createWorkspaceSessionContribution({
      sessions,
      projectId: () => 'project',
      agentSteps: { origins: () => Promise.resolve(origins), title },
    });

    const result = await read('spec', { authz: { can: () => true } as never });
    const data = result.section.state === 'available' ? result.section.data : undefined;

    expect(data?.items.map((item) => [item.id, item.title])).toEqual([
      ['old', 'Break the solution down · attempt 1'],
      ['untitled', 'Implement · attempt 2'],
      // A title the owner gave is kept.
      ['renamed', 'My notes'],
    ]);
    // Each row carries its structured origin, so a client words its lines without parsing titles.
    expect(data?.items.map((item) => item.agentStep)).toEqual([...origins.values()]);
    expect(result.sessionStarts?.map((start) => start.title)).toEqual(
      data?.items.map((item) => item.title),
    );

    // A title source that fails keeps the stored titles.
    const failing = createWorkspaceSessionContribution({
      sessions,
      projectId: () => 'project',
      agentSteps: { origins: () => Promise.reject(new Error('definitions unreadable')), title },
    });
    const fallback = await failing('spec', { authz: { can: () => true } as never });
    expect(
      fallback.section.state === 'available'
        ? fallback.section.data.items.map((item) => item.title)
        : [],
    ).toEqual(['Agent step execution', undefined, 'My notes']);
    expect(
      fallback.section.state === 'available'
        ? fallback.section.data.items.some((item) => item.agentStep)
        : true,
    ).toBe(false);
  });
});
