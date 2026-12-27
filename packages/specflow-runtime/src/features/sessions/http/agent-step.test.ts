import type { CheckoutWriteLock, SessionInfo } from '@nevo/specflow-contracts/sessions';
import { SpecCapabilities } from '@nevo/specflow-contracts/specs';
import type { FastifyRequest } from 'fastify';
import { expect, it, vi } from 'vitest';

import { withAgentAttempt } from './agent-step';

it('lets only who manages the Specification answer the Task change of its agent', () => {
  const attempt = {
    attemptId: 'attempt-1',
    open: true,
    input: 'live',
    messages: [],
    taskChanges: [{ proposalId: 'p', state: 'open' }],
  } as unknown as NonNullable<SessionInfo['agentAttempt']>;
  const read = (allowed: boolean, agentAttempt = attempt) => {
    const session = { capabilities: { view: true, manage: true } } as SessionInfo;
    const can = vi.fn((_asked: { readonly capability: unknown }) => allowed);
    withAgentAttempt({ session }, agentAttempt, { authz: { can } } as unknown as FastifyRequest, {
      projectId: 'project',
      specId: 'spec-1',
      sessionId: 'session',
    });

    return { session, can };
  };

  const manager = read(true);
  expect(manager.session).toMatchObject({
    agentAttempt: attempt,
    capabilities: { taskChange: true },
  });
  expect(manager.can.mock.calls[0]![0].capability).toBe(SpecCapabilities.capabilities.Manage);
  // Managing the Session is not enough.
  expect(read(false).session.capabilities.taskChange).toBe(false);

  const { taskChanges: _none, ...without } = attempt;
  expect(read(true, without).session.capabilities).not.toHaveProperty('taskChange');
});

it('promises no read-only answer while an attempt is open: its messages are the attempt’s', () => {
  const lockOf = (open: boolean | undefined) => {
    const read: { session: SessionInfo; checkoutWriteLock: CheckoutWriteLock } = {
      session: { capabilities: {} } as SessionInfo,
      checkoutWriteLock: {
        active: true,
        readOnlyFallback: true,
        gitOperation: { kind: 'merge', startedBy: 'git' },
      },
    };
    const attempt =
      open === undefined
        ? undefined
        : { attemptId: 'attempt-1', open, input: 'live' as const, messages: [] };
    withAgentAttempt(read, attempt, {} as FastifyRequest, {
      projectId: 'project',
      sessionId: 'session',
    });

    return read.checkoutWriteLock;
  };

  expect(lockOf(true)).toEqual({
    active: true,
    readOnlyFallback: false,
    gitOperation: { kind: 'merge', startedBy: 'git' },
  });
  // Without one, or once it ended, a message is an ordinary Turn.
  expect(lockOf(false).readOnlyFallback).toBe(true);
  expect(lockOf(undefined).readOnlyFallback).toBe(true);
});
