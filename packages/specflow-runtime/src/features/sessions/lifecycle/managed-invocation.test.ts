import { AGENT_GIT_ENVIRONMENT } from './agent-git-environment';
import { randomUUID } from 'node:crypto';
import { expect, it, vi } from 'vitest';
import { createManagedInvocation } from './managed-invocation';
import { createMockDriver } from '../providers/mock';
import type { Invocation, ProviderOperation, SessionDriver } from '../providers/driver';
import type { DriverFact } from '../persistence/protocol';
import type { InvocationCapabilityBinding } from './invocation-capabilities';
import type { SessionEffectClaim, SessionEffectIdentity, SessionEffects } from './effects';
import { SessionError } from '../errors';

type Result = Extract<DriverFact, { kind: 'outcome' }>;
/** What a launching driver does: record its process's evidence, then cross the dispatch barrier. */
async function launched(invocation: Invocation) {
  await invocation.recordProcess!({ platform: 'posix', groupId: 4242 });
  await invocation.beforeDispatch!();
}

function fixture(
  source: 'native-result' | 'forced-stop' | 'host-stopped' = 'native-result',
  claimed = '/verified/workspace',
) {
  const order: string[] = [];
  const result: Result =
    source === 'host-stopped'
      ? {
          kind: 'outcome',
          outcome: 'interrupted',
          error: { code: 'INTERRUPTED', message: 'SpecFlow stopped the process.' },
        }
      : { kind: 'outcome', outcome: source === 'forced-stop' ? 'cancelled' : 'completed' };
  let phase = 'admitted';
  const claim = {
    workspace: claimed,
    dispatch: vi.fn(() => {
      order.push('engine-dispatch');
      phase = 'dispatched';

      return Promise.resolve();
    }),
    abandon: vi.fn(() => {
      phase = 'settled';

      return Promise.resolve();
    }),
    unknown: vi.fn(() => {
      if (phase !== 'settled') {
        phase = 'unknown';
      }

      return Promise.resolve();
    }),
    settle: vi.fn(() => {
      order.push('engine-settle');
      phase = 'settled';

      return Promise.resolve();
    }),
  } satisfies SessionEffectClaim;
  const effects: SessionEffects = {
    admit: vi.fn(() => {
      order.push('engine-admit');

      return Promise.resolve(claim);
    }),
    reconcile: () => Promise.resolve(undefined),
    settleStopped: () => Promise.reject(new Error('Unexpected native-stop settlement')),
  };
  const start = vi.fn(
    (invocation: Invocation, emit: (fact: DriverFact) => Promise<void>): ProviderOperation => {
      order.push('driver-start');

      return {
        done: (async () => {
          await launched(invocation);
          await emit(result);
        })(),
        settlement: Promise.resolve({ process: 'stopped', source, result }),
        respond: () => Promise.resolve({ deliveredKeys: [] }),
      };
    },
  );
  const driver: SessionDriver = { ...createMockDriver(), supportsManagedWrites: true, start };
  const invocation: Invocation = {
    sessionId: randomUUID(),
    turnId: randomUUID(),
    invocationId: randomUUID(),
    request: { requestId: randomUUID(), message: 'Do work' },
    selection: { providerId: 'claude', mode: 'workspace-write', providerModeId: 'acceptEdits' },
    executionContext: {
      kind: 'read-only',
      workspace: '/verified/workspace',
      temporaryRoot: '/owned/temp',
      workspaceIdentity: 'b'.repeat(64),
    },
    recordProcess: vi.fn(() => {
      order.push('process-identity');

      return Promise.resolve();
    }),
    beforeDispatch: vi.fn(() => {
      order.push('dispatch-intent');

      return Promise.resolve();
    }),
  };
  const persist = vi.fn(() => Promise.resolve());
  const finalize = vi.fn(() => {
    order.push('canonical-outcome');

    return Promise.resolve();
  });
  const stop = vi.fn();
  const options = {
    invocation,
    binding: 'a'.repeat(64),
    effects,
    driver,
    signal: new AbortController().signal,
    closing: new AbortController().signal,
    persist,
    finalize,
    stop,
  };

  return { options, order, result, claim, start, persist, finalize, phase: () => phase };
}

it('admits before launching and proves settlement before canonical terminal publication', async () => {
  const f = fixture();
  await createManagedInvocation(f.options).done;
  expect(f.order).toEqual([
    'engine-admit',
    'driver-start',
    'process-identity',
    'engine-dispatch',
    'dispatch-intent',
    'engine-settle',
    'canonical-outcome',
  ]);
  expect(f.start.mock.calls[0]![0].executionContext).toMatchObject({
    kind: 'workspace-write',
    admission: {
      operationId: f.options.invocation.invocationId,
      scope: 'project',
      workspace: '/verified/workspace',
    },
  });
  expect(f.persist).not.toHaveBeenCalled();
  expect(f.finalize).toHaveBeenCalledWith(f.result, 'native-result', false);
});
it("names a resolver Turn's branch update and the agent it runs with in the admitted identity", async () => {
  const f = fixture();
  const operationId = randomUUID();
  f.options.invocation.selection = { ...f.options.invocation.selection, modelId: 'model-a' };
  const admitted: SessionEffectIdentity[] = [];
  const effects: SessionEffects = {
    ...f.options.effects,
    admit: (identity) => {
      admitted.push(identity);

      return f.options.effects.admit(identity);
    },
  };
  await createManagedInvocation({ ...f.options, effects, branchUpdate: { operationId } }).done;
  const [identity] = admitted;
  expect(identity?.branchUpdate).toEqual({
    operationId,
    turnId: f.options.invocation.turnId,
    agent: { provider: 'claude', model: 'model-a' },
  });
  expect(identity?.attemptId).toBeUndefined();
});
it('retains an unknown claim after a forced stop without an authoritative native terminal result', async () => {
  const f = fixture('forced-stop');
  await createManagedInvocation(f.options).done;
  expect(f.claim.settle).not.toHaveBeenCalled();
  expect(f.finalize).not.toHaveBeenCalled();
  expect(f.phase()).toBe('unknown');
  expect(f.persist).toHaveBeenCalledWith(expect.objectContaining({ kind: 'lost' }));
});
it('stores who ended a lost process with the lost Turn', async () => {
  const f = fixture();
  const stop = { by: 'provider' as const, detail: 'The process ended.' };
  f.start.mockImplementation((invocation) => ({
    done: launched(invocation),
    settlement: Promise.resolve({ process: 'stopped', source: 'unverified', stop }),
    respond: () => Promise.resolve({ deliveredKeys: [] }),
  }));
  await createManagedInvocation(f.options).done;
  expect(f.phase()).toBe('unknown');
  expect(f.persist).toHaveBeenCalledWith(expect.objectContaining({ kind: 'lost', stop }));
});
it('settles the claim as interrupted when SpecFlow itself stopped the process and proved it ended', async () => {
  const f = fixture('host-stopped');
  await createManagedInvocation(f.options).done;
  expect(f.claim.settle).toHaveBeenCalledWith(
    { process: 'stopped', outcome: 'interrupted' },
    f.options.closing,
  );
  expect(f.claim.unknown).not.toHaveBeenCalled();
  expect(f.finalize).toHaveBeenCalledWith(f.result, 'native-result', false);
  expect(f.persist).not.toHaveBeenCalledWith(expect.objectContaining({ kind: 'lost' }));
});
it('preserves the Engine receipt when canonical persistence fails, without redispatch', async () => {
  const f = fixture();
  f.finalize.mockRejectedValue(new SessionError('SESSION_STORE_UNAVAILABLE', 'Store unavailable.'));
  await createManagedInvocation(f.options).done;
  expect(f.phase()).toBe('settled');
  expect(f.start).toHaveBeenCalledTimes(1);
  expect(f.persist).toHaveBeenCalledWith(expect.objectContaining({ kind: 'lost' }));
});
it('says in the conversation which record kept the agent from starting', async () => {
  const f = fixture();
  f.options.effects.admit = () =>
    Promise.reject(
      new SessionError('TURN_CONFLICT', 'SpecFlow cannot read x.json.', {
        reason: 'workflow-record-unreadable',
      }),
    );
  await createManagedInvocation(f.options).done;
  expect(f.persist).toHaveBeenLastCalledWith(
    expect.objectContaining({
      kind: 'text',
      text: 'SpecFlow cannot read x.json.',
      notice: 'error',
    }),
  );
  expect(f.finalize).toHaveBeenCalledWith(
    expect.objectContaining({ outcome: 'failed' }),
    'not-dispatched',
  );
});
it('does not launch when admission conflicts with another writer', async () => {
  const f = fixture();
  f.options.effects.admit = () =>
    Promise.reject(new SessionError('TURN_CONFLICT', 'Project busy.'));
  await createManagedInvocation(f.options).done;
  expect(f.start).not.toHaveBeenCalled();
  expect(f.finalize).toHaveBeenCalledWith(
    expect.objectContaining({ outcome: 'failed' }),
    'not-dispatched',
  );
});
it.each([
  ['the owner stopped it', undefined, 'cancelled'],
  ['the Runtime shut down', 'shutdown', 'interrupted'],
])('ends as stopped while it waited to be admitted when %s', async (_case, reason, outcome) => {
  const f = fixture();
  const controller = new AbortController();
  f.options.effects.admit = (_identity, options) =>
    new Promise((_resolve, reject) => {
      options!.signal!.addEventListener('abort', () =>
        reject(new SessionError('TURN_CONFLICT', 'Project busy.')),
      );
    });
  const { done } = createManagedInvocation({ ...f.options, signal: controller.signal });
  controller.abort(reason);
  await done;
  expect(f.start).not.toHaveBeenCalled();
  expect(f.finalize).toHaveBeenCalledWith(expect.objectContaining({ outcome }), 'not-dispatched');
});
it('does not manufacture a failed outcome if the driver throws after invocation', async () => {
  const f = fixture();
  f.start.mockImplementation(() => {
    throw new Error('Unknown driver startup.');
  });
  await createManagedInvocation(f.options).done;
  // Nothing was recorded or dispatched: the claim keeps its not-dispatched proof for recovery.
  expect(f.phase()).toBe('admitted');
  expect(f.persist).toHaveBeenCalledWith(expect.objectContaining({ kind: 'lost' }));
  expect(f.finalize).not.toHaveBeenCalled();
});
it('rejects contradictory outcome facts despite a later positive receipt', async () => {
  const f = fixture();
  f.start.mockImplementation((invocation, emit) => ({
    done: (async () => {
      await launched(invocation);
      await emit(f.result);
      await emit({ kind: 'outcome', outcome: 'failed' });
    })(),
    settlement: Promise.resolve({ process: 'stopped', source: 'native-result', result: f.result }),
    respond: () => Promise.resolve({ deliveredKeys: [] }),
  }));
  await createManagedInvocation(f.options).done;
  expect(f.phase()).toBe('unknown');
  expect(f.finalize).not.toHaveBeenCalled();
});
it('requires explicit process-owner evidence even if an adapter declares writable support', async () => {
  const f = fixture();
  f.start.mockImplementation((invocation, emit) => ({
    done: (async () => {
      await launched(invocation);
      await emit(f.result);
    })(),
    respond: () => Promise.resolve({ deliveredKeys: [] }),
  }));
  await createManagedInvocation(f.options).done;
  expect(f.phase()).toBe('unknown');
  expect(f.finalize).not.toHaveBeenCalled();
});

it('never starts a write driver outside the root the Engine claimed', async () => {
  const f = fixture('native-result', '/another/worktree');
  await createManagedInvocation(f.options).done;

  expect(f.start).not.toHaveBeenCalled();
  expect(f.claim.dispatch).not.toHaveBeenCalled();
  expect(f.claim.abandon).toHaveBeenCalledOnce();
  expect(f.finalize).toHaveBeenCalledWith(
    expect.objectContaining({ outcome: 'failed' }),
    'not-dispatched',
  );
});

it('retires a claim as never dispatched when the driver fails before recording its process', async () => {
  const f = fixture();
  const failed: Result = {
    kind: 'outcome',
    outcome: 'failed',
    error: { code: 'PROVIDER_UNAVAILABLE', message: 'Claude is unavailable.' },
  };
  f.start.mockImplementation((_invocation, emit) => ({
    done: emit(failed),
    settlement: Promise.resolve({ process: 'stopped', source: 'not-started', result: failed }),
    respond: () => Promise.resolve({ deliveredKeys: [] }),
  }));
  await createManagedInvocation(f.options).done;
  expect(f.claim.dispatch).not.toHaveBeenCalled();
  expect(f.claim.abandon).toHaveBeenCalledOnce();
  expect(f.finalize).toHaveBeenCalledWith(failed, 'not-dispatched');
});

it('refuses to cross the dispatch barrier before the process evidence and the claim are durable', async () => {
  const f = fixture();
  let refused: unknown;
  f.start.mockImplementation((invocation) => ({
    done: invocation.beforeDispatch!().catch((error: unknown) => {
      refused = error;
    }),
    settlement: Promise.resolve({ process: 'stopped', source: 'not-started' }),
    respond: () => Promise.resolve({ deliveredKeys: [] }),
  }));
  await createManagedInvocation(f.options).done;
  expect(refused).toMatchObject({ code: 'SESSION_RECOVERY_REQUIRED' });
  expect(f.options.invocation.beforeDispatch).not.toHaveBeenCalled();
  expect(f.claim.dispatch).not.toHaveBeenCalled();
  expect(f.phase()).toBe('settled');
});

/** A Turn of a Session associated with Specification S1. */
function inSpecification(f: ReturnType<typeof fixture>) {
  f.options.invocation.executionContext = {
    ...f.options.invocation.executionContext,
    specId: 'S1',
  } as Invocation['executionContext'];
}

it('gives a Specification Turn its capability: active once dispatched, revoked before the claim settles, redacted from stored facts', async () => {
  const f = fixture();
  inSpecification(f);
  const secret = 'nvcap_' + 'x'.repeat(43);
  const grant = {
    environment: { NEVO_AGENT_CAPABILITY: secret, NEVO_AGENT_BROKER: '/broker' },
    secrets: [secret],
    activate: vi.fn(() => f.order.push('capability-active')),
    // Idempotent, as the port requires: the first revocation counts.
    revoke: vi.fn(async () => {
      // The broker's calls drain first: settlement waits for the revocation to resolve.
      await Promise.resolve();
      if (!f.order.includes('capability-revoked')) {
        f.order.push('capability-revoked');
      }

      return 'drained' as const;
    }),
    redact: (text: string) => text.split(secret).join('[redacted]'),
  };
  const mint = vi.fn(() => {
    f.order.push('capability-minted');

    return Promise.resolve(grant);
  });
  f.start.mockImplementation((invocation, emit) => ({
    done: (async () => {
      expect(invocation.runtimeEnvironment).toEqual({
        values: { ...AGENT_GIT_ENVIRONMENT, ...grant.environment },
        secrets: [secret],
      });
      await launched(invocation);
      await emit({
        kind: 'text',
        key: 'tool-1',
        channel: 'tool-output',
        text: 'NEVO_AGENT_CAPABILITY=' + secret,
      });
      await emit(f.result);
    })(),
    settlement: Promise.resolve({
      process: 'stopped' as const,
      source: 'native-result' as const,
      result: f.result,
    }),
    respond: () => Promise.resolve({ deliveredKeys: [] }),
  }));
  await createManagedInvocation({ ...f.options, capabilities: { mint } }).done;
  expect(mint).toHaveBeenCalledWith(
    expect.objectContaining({ specId: 'S1', workspace: '/verified/workspace' }),
  );
  expect(f.order).toEqual([
    'engine-admit',
    'capability-minted',
    'process-identity',
    'engine-dispatch',
    'capability-active',
    'dispatch-intent',
    'capability-revoked',
    'engine-settle',
    'canonical-outcome',
  ]);
  expect(JSON.stringify(f.persist.mock.calls)).not.toContain(secret);
  expect(f.persist).toHaveBeenCalledWith({
    kind: 'text',
    key: 'tool-1',
    channel: 'tool-output',
    text: 'NEVO_AGENT_CAPABILITY=[redacted]',
  });
});

it.each([true, false])('tells the broker that a Turn only plans (%s)', async (plans) => {
  const f = fixture();
  inSpecification(f);
  f.options.driver.plansOnly = () => plans;
  const mint = vi.fn((_binding: InvocationCapabilityBinding) =>
    Promise.reject(new SessionError('PROVIDER_UNAVAILABLE', 'Enough for this test.')),
  );
  await createManagedInvocation({ ...f.options, capabilities: { mint } }).done;
  expect(mint.mock.calls[0]![0].planning).toBe(plans ? true : undefined);
});

it('abandons the claim as never dispatched when no capability may be minted', async () => {
  const f = fixture();
  inSpecification(f);
  const mint = vi.fn(() =>
    Promise.reject(new SessionError('PROVIDER_UNAVAILABLE', 'Broker unavailable.')),
  );
  await createManagedInvocation({ ...f.options, capabilities: { mint } }).done;
  expect(f.start).not.toHaveBeenCalled();
  expect(f.claim.abandon).toHaveBeenCalled();
  expect(f.finalize).toHaveBeenCalledWith(
    expect.objectContaining({ outcome: 'failed' }),
    'not-dispatched',
  );
});

it('marks the claim unknown, never settled, when a broker call outlives the revocation wait', async () => {
  const f = fixture();
  inSpecification(f);
  const revoke = vi.fn(() => Promise.resolve('timed-out' as const));
  const mint = vi.fn(() =>
    Promise.resolve({
      environment: { NEVO_AGENT_CAPABILITY: 'nvcap_' + 'y'.repeat(43) },
      secrets: [],
      activate: () => undefined,
      revoke,
      redact: (text: string) => text,
    }),
  );
  await createManagedInvocation({ ...f.options, capabilities: { mint } }).done;
  expect(revoke).toHaveBeenCalledTimes(1);
  expect(f.claim.settle).not.toHaveBeenCalled();
  expect(f.claim.unknown).toHaveBeenCalled();
  expect(f.phase()).toBe('unknown');
  expect(f.finalize).not.toHaveBeenCalled();
  expect(f.persist).toHaveBeenCalledWith(expect.objectContaining({ kind: 'lost' }));
});
it('hands a supporting driver only the recognised allowlist and reports the ignored rules', async () => {
  const f = fixture();
  f.options.driver.supportsPermissionAllowlist = true;
  await createManagedInvocation({
    ...f.options,
    permissions: { allow: ['Read(src/**)', 'Write', 'Bash(nevo-specflow tasks list *)'] },
  }).done;
  expect(f.start.mock.calls[0]![0].permissions).toEqual({
    allow: ['Read(src/**)', 'Bash(nevo-specflow tasks list *)'],
  });
  expect(f.persist).toHaveBeenCalledWith(
    expect.objectContaining({ kind: 'text', text: expect.stringContaining('"Write"') as string }),
  );
});
it('reports not supported instead of faking an allowlist for a driver without one', async () => {
  const f = fixture();
  await createManagedInvocation({ ...f.options, permissions: { allow: ['Read(src/**)'] } }).done;
  expect(f.start.mock.calls[0]![0].permissions).toBeUndefined();
  expect(f.persist).toHaveBeenCalledWith(
    expect.objectContaining({
      kind: 'text',
      text: expect.stringContaining('not supported') as string,
    }),
  );
});
it('leaves a Turn without an allowlist unchanged', async () => {
  const f = fixture();
  await createManagedInvocation(f.options).done;
  expect(f.start.mock.calls[0]![0].permissions).toBeUndefined();
  expect(f.persist).not.toHaveBeenCalled();
});
