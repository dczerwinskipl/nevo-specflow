import type { AgentAttemptJournal } from '@nevo/specflow-engine';
import { describe, expect, it } from 'vitest';

import { checkoutHoldOf, type HoldingClaim } from './checkout-hold';

const journalOf = (taskId: string, sessionId: string) =>
  ({
    subject: { kind: 'task', specId: 'spec-1', taskId },
    actor: { class: 'agent', details: { provider: 'claude', sessionId } },
  }) as unknown as AgentAttemptJournal;

describe('the project hold', () => {
  it('names the first agent claim with a journal, an unknown outcome first', async () => {
    const claims: HoldingClaim[] = [
      { phase: 'dispatched', intent: { ownerId: 's-a', attempt: { attemptId: 'working' } } },
      { phase: 'unknown', intent: { ownerId: 's-b', attempt: { attemptId: 'gone' } } },
      { phase: 'unknown', intent: { ownerId: 's-c', attempt: { attemptId: 'unknown' } } },
      { phase: 'dispatched', intent: { ownerId: 's-d' } },
    ];
    const journals = new Map([
      ['working', journalOf('api', 's-a')],
      ['unknown', journalOf('screen', 's-c')],
    ]);
    const sources = {
      journal: (id: string) => Promise.resolve(journals.get(id)),
      title: () => Promise.resolve('Screen'),
    };

    expect(await checkoutHoldOf(claims, sources)).toEqual({
      kind: 'agent-outcome-unknown',
      subject: { specId: 'spec-1', taskId: 'screen', title: 'Screen' },
      sessionId: 's-c',
    });
    journals.delete('unknown');
    expect(await checkoutHoldOf(claims, sources)).toMatchObject({
      kind: 'agent-working',
      subject: { taskId: 'api' },
    });
    expect(await checkoutHoldOf(claims.slice(3), sources)).toBeUndefined();
  });

  it('names an agent whose journal is gone by the run of its attempt, else by its Session', async () => {
    const claim: HoldingClaim = {
      phase: 'dispatched',
      intent: { ownerId: 's-a', attempt: { attemptId: 'gone' } },
    };
    const sources = {
      journal: () => Promise.resolve(undefined),
      title: () => Promise.resolve('Title'),
      turnSubject: { kind: 'specification', specId: 'spec-1' } as const,
    };

    expect(
      await checkoutHoldOf([claim], {
        ...sources,
        recorded: (attemptId) =>
          Promise.resolve(
            attemptId === 'gone' ? { kind: 'task', specId: 'spec-1', taskId: 'api' } : undefined,
          ),
      }),
    ).toEqual({
      kind: 'agent-working',
      subject: { specId: 'spec-1', taskId: 'api', title: 'Title' },
      sessionId: 's-a',
    });
    // The agent of another Specification in this checkout.
    expect(await checkoutHoldOf([claim], sources)).toEqual({
      kind: 'agent-working',
      subject: { specId: 'spec-1', title: 'Title' },
      sessionId: 's-a',
      sessionTurn: true,
    });
  });

  it("names a Session's own Turn (no attempt) as the Specification held by that Session", async () => {
    const turn: HoldingClaim = { phase: 'dispatched', intent: { ownerId: 'session-adhoc' } };
    const sources = {
      journal: () => Promise.resolve(undefined),
      title: () => Promise.resolve('Single sign-on'),
    };

    expect(await checkoutHoldOf([turn], sources)).toBeUndefined();
    expect(
      await checkoutHoldOf([turn], {
        ...sources,
        turnSubject: { kind: 'specification', specId: 'spec-1' },
      }),
    ).toEqual({
      kind: 'agent-working',
      subject: { specId: 'spec-1', title: 'Single sign-on' },
      sessionId: 'session-adhoc',
      sessionTurn: true,
    });
  });
});
