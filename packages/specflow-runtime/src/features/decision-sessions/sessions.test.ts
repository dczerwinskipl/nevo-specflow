import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { AgentNoteEntry, DecisionCarrier } from '@nevo/specflow-contracts/documents';
import type { AgentOption } from '@nevo/specflow-engine';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createDecisionSessions, type CarryOutRequest } from './sessions';
import { createDecisionStartStore } from './store';

const SPEC = 'spec-1';
const ALLOW = ['Bash(nevo-specflow tasks create *)'];

let directory = '';
beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'decision-sessions-'));
});
afterEach(() => rm(directory, { recursive: true, force: true }));

const owner = (reason: Extract<DecisionCarrier, { kind: 'owner' }>['reason']): DecisionCarrier => ({
  kind: 'owner',
  reason,
});

/** A decided request, its Sessions and what they were asked. */
function setup() {
  const state = {
    carrier: { kind: 'automation' } as DecisionCarrier,
    current: { eventId: 'decision-1', instruction: 'Add a Task for the export.' },
    option: undefined as AgentOption | undefined,
    /** Fails the start: before its Turn is recorded, or after it. */
    failsBefore: undefined as Error | undefined,
    failsAfter: undefined as Error | undefined,
    onStart: undefined as (() => Promise<void>) | undefined,
    turn: 'working' as 'working' | 'asks' | 'ended' | 'unknown',
  };
  const created: { sessionId: string; input: object; origin: object }[] = [];
  const started: {
    sessionId: string;
    turnId: string;
    input: { message: string };
    options: object;
  }[] = [];
  const checked: object[] = [];
  const store = createDecisionStartStore(() => directory);
  const sessions = createDecisionSessions({
    store,
    readNote: () =>
      Promise.resolve({
        note: {
          id: 'note-1',
          title: 'Export needs a Task',
          actor: { provider: 'claude', model: 'model-a', archetype: 'implementer' },
        },
        events: [],
        state: {
          status: 'open',
          decision: { phase: 'awaiting-execution', current: state.current, carrier: state.carrier },
        },
      } as unknown as AgentNoteEntry),
    sessions: () =>
      ({
        provider: () => ({
          defaultModeId: 'acceptEdits',
          providerModes: [
            { modeId: 'plan', title: 'Plan', mode: 'read-only', readiness: 'ready' },
            {
              modeId: 'acceptEdits',
              title: 'Accept edits',
              mode: 'workspace-write',
              readiness: 'ready',
            },
          ],
        }),
        validate: () => Promise.resolve(),
        create: (_principal: string, input: object, origin: object, ids: { sessionId: string }) => {
          created.push({ ...ids, input, origin });

          return Promise.resolve({});
        },
        async start(
          _principal: string,
          sessionId: string,
          input: { message: string },
          options: { ids: { turnId: string } },
        ) {
          await state.onStart?.();
          if (state.failsBefore) {
            throw state.failsBefore;
          }

          started.push({ sessionId, turnId: options.ids.turnId, input, options });
          if (state.failsAfter) {
            throw state.failsAfter;
          }
        },
        hasSession: (id: string) =>
          Promise.resolve(created.some(({ sessionId }) => sessionId === id)),
        hasTurn: (_id: string, turn: string) =>
          Promise.resolve(started.some(({ turnId }) => turnId === turn)),
        snapshot: () => {
          const { turnId } = started.at(-1)!;

          return Promise.resolve({
            ...(state.turn === 'ended'
              ? {}
              : {
                  activeTurn: { turnId, state: state.turn === 'unknown' ? 'unknown' : 'running' },
                }),
            ...(state.turn === 'asks' ? { interaction: { turnId } } : {}),
          });
        },
      }) as never,
    agents: {
      checkSession: (_specId, launch) => {
        checked.push(launch);

        return Promise.resolve(state.option ?? { kind: 'available', launch });
      },
      permissionsFor: () => Promise.resolve({ source: 'default', allow: ALLOW }),
    },
    now: () => new Date('2026-12-25T12:00:00.000Z'),
  });
  const carryOut = (by: Partial<CarryOutRequest> = {}) =>
    sessions.carryOut({
      specId: SPEC,
      noteId: 'note-1',
      decisionId: 'decision-1',
      requestId: 'request-1',
      startedBy: 'automation',
      principal: 'someone',
      ...by,
    });
  const lastTry = async () => (await sessions.tries(SPEC)).get(state.current.eventId);

  return { state, created, started, checked, store, sessions, carryOut, lastTry };
}

const refusal = { code: 'WORKFLOW_NOTE_STATE_INVALID' };

describe('the start of an agent for a decision', () => {
  it('opens a Session of the Specification with the commands of a step and nothing else', async () => {
    const f = setup();
    const { sessionId, turnId } = await f.carryOut();
    expect(f.checked).toEqual([{ archetype: 'implementer', provider: 'claude', model: 'model-a' }]);
    expect(f.created).toMatchObject([
      {
        sessionId,
        // The mode of a new Session of a step.
        input: {
          providerId: 'claude',
          modelId: 'model-a',
          mode: 'workspace-write',
          providerModeId: 'acceptEdits',
          title: 'Export needs a Task',
        },
        origin: { specId: SPEC, taskIds: [] },
      },
    ]);
    expect(f.started).toMatchObject([
      { sessionId, turnId, options: { mustWrite: true, agentPermissions: { allow: ALLOW } } },
    ]);
    const { message } = f.started[0]!.input;
    expect(message).toContain('Add a Task for the export.');
    expect(message).toContain(`notes resolve ${SPEC} note-1`);
    expect(message).toContain('--decision decision-1');
    expect(message).toContain(`notes escalate ${SPEC} note-1`);
    expect(await f.lastTry()).toEqual({
      state: 'working',
      startedBy: 'automation',
      sessionId,
      provider: 'claude',
      startedAt: '2026-12-25T12:00:00.000Z',
    });
  });

  it('is written down before it is made', async () => {
    const f = setup();
    f.state.onStart = async () => {
      expect(await f.store.read(SPEC)).toMatchObject([{ decisionId: 'decision-1' }]);
      expect(await f.lastTry()).toMatchObject({ state: 'working' });
    };

    await f.carryOut();
    expect(f.started).toHaveLength(1);
  });

  it('answers the same request with the Session it started', async () => {
    const f = setup();
    const first = await f.carryOut();
    f.state.carrier = owner('not-carried-out');
    expect(await f.carryOut()).toEqual(first);
    expect(f.started).toHaveLength(1);
  });

  it('is made by automation once per decision, and by the owner again after its end', async () => {
    const f = setup();
    await f.carryOut();
    await expect(f.carryOut({ requestId: 'request-2' })).rejects.toMatchObject(refusal);
    await expect(f.carryOut({ requestId: 'request-2', startedBy: 'owner' })).rejects.toMatchObject(
      refusal,
    );

    f.state.turn = 'ended';
    expect(await f.lastTry()).toMatchObject({ state: 'ended' });
    await expect(f.carryOut({ requestId: 'request-2' })).rejects.toMatchObject(refusal);

    f.state.carrier = owner('not-carried-out');
    await f.carryOut({ requestId: 'request-3', startedBy: 'owner' });
    expect(f.started).toHaveLength(2);
  });

  it('is made once by two requests at the same moment', async () => {
    const f = setup();
    const results = await Promise.allSettled([
      f.carryOut(),
      f.carryOut({ requestId: 'request-2', startedBy: 'owner' }),
    ]);
    expect(results.map(({ status }) => status).sort()).toEqual(['fulfilled', 'rejected']);
    expect(f.started).toHaveLength(1);
  });

  it('counts for nothing when no Turn was started', async () => {
    const f = setup();
    f.state.failsBefore = new Error('no');
    await expect(f.carryOut()).rejects.toThrow('no');
    expect(await f.store.read(SPEC)).toEqual([]);

    f.state.failsBefore = undefined;
    await f.carryOut();
    expect(f.created).toHaveLength(1);
    expect(f.started).toHaveLength(1);
  });

  it('counts when it failed after its Turn was recorded', async () => {
    const f = setup();
    f.state.failsAfter = new Error('late');
    const { turnId } = await f.carryOut();
    expect(f.started).toMatchObject([{ turnId }]);
    expect(await f.lastTry()).toMatchObject({ state: 'working' });
  });

  it('is given up when it is not wanted any more, with nothing written', async () => {
    const f = setup();
    const stillWanted = () => Promise.reject(new Error('paused'));
    await expect(f.carryOut({ stillWanted })).rejects.toThrow('paused');
    expect(await f.store.read(SPEC)).toEqual([]);
    expect(f.created).toEqual([]);
  });

  it('uses the agent the owner chose', async () => {
    const f = setup();
    f.state.carrier = owner('automation-off');
    await f.carryOut({
      startedBy: 'owner',
      agent: { provider: 'codex', model: 'model-b', effort: 'high' },
    });
    expect(f.created[0]?.input).toMatchObject({
      providerId: 'codex',
      modelId: 'model-b',
      effort: 'high',
    });
  });

  it('is refused with the reason when the agent cannot start now', async () => {
    const f = setup();
    f.state.option = { kind: 'unavailable', reason: 'checkout-busy' };
    await expect(f.carryOut()).rejects.toMatchObject({ option: { reason: 'checkout-busy' } });
    expect(await f.store.read(SPEC)).toEqual([]);
  });

  it.each<[string, DecisionCarrier, CarryOutRequest['startedBy']]>([
    ['a step does it', { kind: 'step', step: 'fix', title: 'Fix' }, 'owner'],
    ['a result waits for the owner', owner('awaiting-confirmation'), 'owner'],
    ['a person works on the step', owner('person-working'), 'owner'],
    ['nothing can carry it out', owner('no-step'), 'owner'],
    ['it waits for the owner', owner('not-carried-out'), 'automation'],
  ])('is refused when %s', async (_name, carrier, startedBy) => {
    const f = setup();
    f.state.carrier = carrier;
    await expect(f.carryOut({ startedBy })).rejects.toMatchObject(refusal);
    expect(f.checked).toEqual([]);
  });

  it('is refused when the owner decided again', async () => {
    const f = setup();
    f.state.current = { ...f.state.current, eventId: 'decision-2' };
    await expect(f.carryOut()).rejects.toMatchObject(refusal);
  });
});

describe('what became of a start', () => {
  it('says that the agent asks, and that one with an unknown outcome ended', async () => {
    const f = setup();
    await f.carryOut();
    f.state.turn = 'asks';
    expect(await f.lastTry()).toMatchObject({ state: 'asks' });
    f.state.turn = 'unknown';
    expect(await f.lastTry()).toMatchObject({ state: 'ended' });
  });

  it('is no agent when the Runtime stopped before the Turn, or none was chosen', async () => {
    const f = setup();
    await f.store.update(SPEC, () =>
      Promise.resolve([
        {
          decisionId: 'decision-1',
          noteId: 'note-1',
          sessionId: 's',
          turnId: 't',
          provider: 'claude',
          startedBy: 'automation',
          startedAt: '2026-12-25T12:00:00.000Z',
        },
      ]),
    );
    expect(await f.lastTry()).toMatchObject({ state: 'refused' });
    await expect(f.carryOut()).rejects.toMatchObject(refusal);

    f.state.current = { ...f.state.current, eventId: 'decision-2' };
    await f.sessions.leaveToOwner(SPEC, 'note-1', 'decision-2');
    await f.sessions.leaveToOwner(SPEC, 'note-1', 'decision-2');
    expect(await f.lastTry()).toMatchObject({ state: 'refused' });
    expect(await f.store.read(SPEC)).toHaveLength(2);
  });
});
