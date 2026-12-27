import { describe, expect, it } from 'vitest';

import { SPEC, Refusal, pause, record, refused, switchOn, world } from './world.test-support';

const decision = { noteId: 'note-1', decisionId: 'decision-1' };

/** Automation of a Task with one step, and a decision that waits for an agent. */
function decided() {
  const w = world(['one']);
  w.state.carryOut = decision;

  return w;
}

describe('a decision no step carries out', () => {
  it('is carried out by an agent of its own before the next step, once', async () => {
    const w = decided();
    const loop = w.loop();
    await switchOn(loop);
    expect(w.carriedOut).toMatchObject([
      {
        specId: SPEC,
        ...decision,
        requestId: decision.decisionId,
        startedBy: 'automation',
        principal: 'someone',
      },
    ]);
    // The step comes with the next look, and the count shows both agents.
    await loop.look(SPEC);
    expect(w.sent).toHaveLength(1);
    expect(w.carriedOut).toHaveLength(1);
    expect(await record()).toMatchObject({ decisionStarts: 1, started: [{ sequence: 1 }] });
  });

  it('is left alone when the owner pauses while the agent is prepared', async () => {
    const w = decided();
    const loop = w.loop();
    w.state.onCarryOut = async () => {
      w.state.onCarryOut = undefined;
      await pause(loop);
    };

    await switchOn(loop);
    expect(w.carriedOut).toEqual([]);
    expect(w.leftToOwner).toEqual([]);
    expect(await record()).toMatchObject({ state: 'paused' });
  });

  it('is judged again when the owner decided otherwise meanwhile', async () => {
    const w = decided();
    w.state.onCarryOut = () => {
      w.state.onCarryOut = undefined;
      w.state.carryOut = { ...decision, decisionId: 'decision-2' };
    };

    await switchOn(w.loop());
    expect(w.carriedOut).toMatchObject([{ decisionId: 'decision-2' }]);
  });

  it('is not counted again when no agent ran for the start before', async () => {
    const w = decided();
    w.state.carriedOutAgain = true;
    await switchOn(w.loop());
    expect(w.carriedOut).toHaveLength(1);
    expect((await record())?.decisionStarts).toBeUndefined();
  });

  it.each([
    ['owner-state-uncommitted', { kind: 'stopped', cause: 'uncommitted-changes' }],
    ['agent-limit', { kind: 'waiting', cause: 'agent-limit' }],
    ['git-operation-in-progress', { kind: 'waiting', cause: 'git-operation-in-progress' }],
    ['provider-not-ready', { kind: 'stopped', cause: 'agent-unavailable' }],
  ] as const)('says why its agent cannot start (%s)', async (reason, standing) => {
    const w = decided();
    w.state.onCarryOut = () => {
      throw new Refusal('WORKFLOW_AGENT_UNAVAILABLE', { kind: 'unavailable', reason });
    };

    await switchOn(w.loop());
    expect(await record()).toMatchObject({ standing });
    expect(w.leftToOwner).toEqual([]);
  });

  it('waits for a busy checkout and is tried again', async () => {
    const w = decided();
    const loop = w.loop();
    w.state.onCarryOut = () => {
      throw new Refusal('WORKFLOW_AGENT_UNAVAILABLE', {
        kind: 'unavailable',
        reason: 'checkout-busy',
      });
    };

    await switchOn(loop);
    expect(await record()).toMatchObject({ standing: { kind: 'waiting', cause: 'checkout-busy' } });
    expect(w.sent).toEqual([]);

    w.state.onCarryOut = undefined;
    await loop.look(SPEC);
    expect(w.carriedOut).toHaveLength(1);
  });

  it('has the providers read again while its agent is not ready', async () => {
    const w = decided();
    w.state.onCarryOut = () => {
      throw new Refusal('WORKFLOW_AGENT_UNAVAILABLE', refused('agent-unavailable'));
    };

    await switchOn(w.loop());
    expect(w.count.rechecks).toBe(1);
  });

  it('goes to the owner when no agent is chosen for it', async () => {
    const w = decided();
    w.state.onCarryOut = () => {
      throw new Refusal('WORKFLOW_AGENT_UNAVAILABLE', {
        kind: 'unavailable',
        reason: 'provider-not-chosen',
      });
    };

    await switchOn(w.loop());
    expect(w.leftToOwner).toEqual([decision.decisionId]);
    expect(w.carriedOut).toEqual([]);
  });

  it('starts nothing for a person who may not run agents any more', async () => {
    const w = decided();
    w.state.manage = false;
    await switchOn(w.loop());
    expect(w.carriedOut).toEqual([]);
    expect(await record()).toMatchObject({ standing: { kind: 'stopped', cause: 'not-allowed' } });
  });
});
