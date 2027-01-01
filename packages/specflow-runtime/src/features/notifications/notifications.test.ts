import Fastify from 'fastify';
import { renderNotificationMessage } from './messages';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { createEventBus } from '../../events';
import { createRuntimeApp } from '../../server/app';
import { registerSharedContracts } from '../../server/shared-contracts';
import { createAutomationRecord } from '../automation/record';
import { createFileAutomationStore, type StoredAutomation } from '../automation/store';
import type { AutomationEvents } from '../automation';
import type { SessionEvents } from '../sessions';
import {
  classifyAutomationStandingNotification,
  classifyInteractionNotification,
  classifyManualStepFinishedNotification,
  classifyManualTurnAwaitingReplyNotification,
  classifyTaskChangeNotification,
  createNotificationsFeature,
  createNotificationStore,
  isProhibitedIpAddress,
  PushSubscriptionValidationError,
  validatePushSubscriptionInput,
  type PushTransport,
} from './index';
import { createDeliveryWorker } from './delivery';
import { generateVapidKeys } from './channels/web-push';

const VALID_SUB = {
  endpoint: 'https://fcm.googleapis.com/fcm/send/example-token-123',
  keys: {
    p256dh:
      'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM',
    auth: 'tBHItJI5svbpez7KI4CCXg',
  },
};

describe('Notification policy', () => {
  it('produces distinct notifications for two questions in one Turn', () => {
    const q1 = classifyInteractionNotification({
      sessionId: 's1',
      turnId: 't1',
      interactionId: 'i1',
      kind: 'question',
      specId: 'SPEC-1',
    });
    const q2 = classifyInteractionNotification({
      sessionId: 's1',
      turnId: 't1',
      interactionId: 'i2',
      kind: 'permission',
      specId: 'SPEC-1',
    });

    const q1b = classifyInteractionNotification({
      sessionId: 's1',
      turnId: 't1',
      interactionId: 'i3',
      kind: 'question',
      specId: 'SPEC-1',
    });
    const qNextTurn = classifyInteractionNotification({
      sessionId: 's1',
      turnId: 't2',
      interactionId: 'i4',
      kind: 'question',
      specId: 'SPEC-1',
    });
    const qOtherSession = classifyInteractionNotification({
      sessionId: 's2',
      turnId: 't1',
      interactionId: 'i5',
      kind: 'question',
      specId: 'SPEC-1',
    });

    expect(q1.logicalId).not.toBe(q2.logicalId);
    expect(q1.logicalId).not.toBe(q1b.logicalId);
    expect(q1.payload.tag).toBe(q1b.payload.tag);
    expect(q1.payload.tag).not.toBe(q2.payload.tag);
    expect(q1.payload.tag).not.toBe(qNextTurn.payload.tag);
    expect(q1.payload.tag).not.toBe(qOtherSession.payload.tag);

    const longId = 'x'.repeat(80);
    const longQ = classifyInteractionNotification({
      sessionId: longId,
      turnId: longId,
      interactionId: 'i6',
      kind: 'question',
    });
    const longPerm = classifyInteractionNotification({
      sessionId: longId,
      turnId: longId,
      interactionId: 'i7',
      kind: 'permission',
    });
    expect(longQ.payload.tag.length).toBeLessThanOrEqual(120);
    expect(longPerm.payload.tag.length).toBeLessThanOrEqual(120);
    expect(longQ.payload.tag).not.toBe(longPerm.payload.tag);
    expect(q1.payload.title).toBe('Agent has a question');
    expect(q2.payload.title).toBe('Agent needs permission');
    expect(q1.payload.body).not.toContain('SPEC-1');
    expect(q1.payload.url).toBe('/sessions/s1');
  });

  it('produces distinct notifications for subsequent task-change proposals in the same attempt', () => {
    const tc1 = classifyTaskChangeNotification({
      specId: 'SPEC-1',
      attemptId: 'att-1',
      proposalId: 'prop-1',
      sessionId: 's1',
    });
    const tc2 = classifyTaskChangeNotification({
      specId: 'SPEC-1',
      attemptId: 'att-1',
      proposalId: 'prop-2',
      sessionId: 's1',
    });

    expect(tc1.logicalId).toBe('task-change:SPEC-1:att-1:prop-1');
    expect(tc2.logicalId).toBe('task-change:SPEC-1:att-1:prop-2');
    expect(tc1.category).toBe('agent-attention');
    expect(tc1.payload.title).toBe('Agent proposes a task change');
    expect(tc1.payload.body).not.toContain('SPEC-1');
  });

  it('notifies for manual completed step with settled result, and suppresses unknown/automated', () => {
    expect(
      classifyManualStepFinishedNotification({
        sessionId: 's1',
        turnId: 't1',
        attemptId: 'att-1',
        specId: 'SPEC-1',
        outcome: 'unknown',
        executionOrigin: 'manual',
        hasSettledResult: true,
      }),
    ).toBeUndefined();

    expect(
      classifyManualStepFinishedNotification({
        sessionId: 's1',
        turnId: 't1',
        attemptId: 'att-1',
        specId: 'SPEC-1',
        outcome: 'completed',
        executionOrigin: 'automation',
        hasSettledResult: true,
      }),
    ).toBeUndefined();

    const manual = classifyManualStepFinishedNotification({
      sessionId: 's1',
      turnId: 't1',
      attemptId: 'att-1',
      specId: 'SPEC-1',
      outcome: 'completed',
      executionOrigin: 'manual',
      hasSettledResult: true,
    });
    expect(manual?.category).toBe('manual-step-finished');
    expect(manual?.payload.url).toBe('/specs/SPEC-1');

    // Manual completed turn without proposal (e.g. agent asked in plain text) notifies awaiting reply
    const awaiting = classifyManualTurnAwaitingReplyNotification({
      sessionId: 's1',
      turnId: 't2',
      specId: 'SPEC-1',
      specTitle: 'Booking',
      agentName: 'Claude',
      outcome: 'completed',
      executionOrigin: 'manual',
      hasProposal: false,
    });
    expect(awaiting?.category).toBe('agent-attention');
    expect(awaiting?.payload.title).toBe('Claude is waiting for a reply');
    expect(awaiting?.payload.url).toBe('/sessions/s1');
    expect(renderNotificationMessage(awaiting!.meta, 'pl')).toEqual({
      title: 'Claude czeka na odpowiedź',
      body: 'Booking\nOdpowiedz, aby agent mógł kontynuować.',
    });

    // Held proposal (commit pending) or automated turn must not emit awaiting-reply
    expect(
      classifyManualTurnAwaitingReplyNotification({
        sessionId: 's1',
        turnId: 't2',
        outcome: 'completed',
        executionOrigin: 'manual',
        hasProposal: true,
      }),
    ).toBeUndefined();
    expect(
      classifyManualTurnAwaitingReplyNotification({
        sessionId: 's1',
        turnId: 't2',
        outcome: 'completed',
        executionOrigin: 'automation',
        hasProposal: false,
      }),
    ).toBeUndefined();
  });

  it('handles automation standings, suppression, redaction, and finished state', () => {
    // Non-actionable waits are suppressed
    for (const cause of [
      'checkout-busy',
      'agent-limit',
      'provider-checking',
      'attempt-commit-pending',
      'answer-saved',
      'agent-asks',
      'agent-stopped',
    ] as const) {
      expect(
        classifyAutomationStandingNotification({
          specId: 'SPEC-1',
          state: 'on',
          standing: { number: 2, kind: 'waiting', cause, since: '2026-12-30T00:00:00Z' },
          canViewProviderLimits: true,
        }),
      ).toBeUndefined();
    }

    // Owner-initiated pause is suppressed
    expect(
      classifyAutomationStandingNotification({
        specId: 'SPEC-1',
        state: 'paused',
        pausedBy: 'owner',
        standing: {
          number: 3,
          kind: 'waiting',
          cause: 'decision-request',
          since: '2026-12-30T00:00:00Z',
        },
        canViewProviderLimits: true,
      }),
    ).toBeUndefined();

    // Provider limit redaction
    const redacted = classifyAutomationStandingNotification({
      specId: 'SPEC-1',
      state: 'on',
      standing: {
        number: 4,
        kind: 'stopped',
        cause: 'provider-limit',
        since: '2026-12-30T00:00:00Z',
      },
      canViewProviderLimits: false,
    });
    expect(redacted?.payload.title).toBe('Agent is unavailable');
    expect(redacted?.payload.body).not.toContain('limit');
    expect(redacted?.payload.body).not.toContain('SPEC-1');

    const plQuestion = renderNotificationMessage(
      {
        kind: 'question',
        agentName: 'Claude',
        specTitle: 'Ddd building blocks foundation',
      },
      'pl',
    );
    expect(plQuestion.title).toBe('Claude zadał pytanie');
    expect(plQuestion.body).toBe(
      'Ddd building blocks foundation\nOdpowiedz, aby agent mógł kontynuować.',
    );

    const plStep = renderNotificationMessage(
      {
        kind: 'manual-step-finished',
        agentName: 'Antigravity',
        specTitle: 'Ddd building blocks foundation',
        taskTitle: 'Domain model',
      },
      'pl',
    );
    expect(plStep.title).toBe('Wynik gotowy do sprawdzenia');
    expect(plStep.body).toBe(
      'Ddd building blocks foundation · Domain model\nAntigravity zakończył pracę.',
    );

    const visible = classifyAutomationStandingNotification({
      specId: 'SPEC-1',
      state: 'on',
      standing: {
        number: 4,
        kind: 'stopped',
        cause: 'provider-limit',
        since: '2026-12-30T00:00:00Z',
      },
      canViewProviderLimits: true,
    });
    expect(visible?.payload.title).toBe('Agent usage limit reached');

    // Finished even though automation switches state to 'off'
    const finished = classifyAutomationStandingNotification({
      specId: 'SPEC-1',
      state: 'off',
      standing: { number: 5, kind: 'finished', since: '2026-12-30T00:00:00Z' },
      canViewProviderLimits: true,
    });
    expect(finished?.category).toBe('automation-completed');
  });
});

describe('SSRF protection', () => {
  it('validates allowed push service endpoints and rejects private/loopback/arbitrary URLs', () => {
    expect(() => validatePushSubscriptionInput(VALID_SUB)).not.toThrow();

    expect(() =>
      validatePushSubscriptionInput({
        ...VALID_SUB,
        endpoint: 'http://fcm.googleapis.com/fcm/send/123',
      }),
    ).toThrow(PushSubscriptionValidationError);

    expect(() =>
      validatePushSubscriptionInput({
        ...VALID_SUB,
        endpoint: 'https://127.0.0.1/push',
      }),
    ).toThrow(PushSubscriptionValidationError);

    expect(() =>
      validatePushSubscriptionInput({
        ...VALID_SUB,
        endpoint: 'https://evil.example.com/push',
      }),
    ).toThrow(PushSubscriptionValidationError);

    expect(isProhibitedIpAddress('127.0.0.1')).toBe(true);
    expect(isProhibitedIpAddress('10.0.0.5')).toBe(true);
    expect(isProhibitedIpAddress('100.117.54.81')).toBe(true);
    expect(isProhibitedIpAddress('169.254.169.254')).toBe(true);
    expect(isProhibitedIpAddress('::1')).toBe(true);
    expect(isProhibitedIpAddress('8.8.8.8')).toBe(false);
  });
});

describe('Notification store and delivery worker', () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    for (const dir of tempDirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('persists VAPID keys, deduplicates deliveries, handles 410 expiry and retries', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'nevo-notif-store-'));
    tempDirs.push(dir);
    const dbPath = join(dir, 'notifications.sqlite');

    const store1 = createNotificationStore(dbPath);
    const vapid1 = store1.getOrCreateVapidIdentity(
      'mailto:test@localhost.invalid',
      generateVapidKeys,
      '2026-12-30T00:00:00Z',
    );
    const sub = store1.upsertSubscription({
      principal: 'alice',
      endpoint: VALID_SUB.endpoint,
      p256dh: VALID_SUB.keys.p256dh,
      auth: VALID_SUB.keys.auth,
      label: 'Chrome · Windows',
      now: '2026-12-30T00:00:00Z',
    });
    // Idempotent upsert returns same ID
    const sub2 = store1.upsertSubscription({
      principal: 'alice',
      endpoint: VALID_SUB.endpoint,
      p256dh: VALID_SUB.keys.p256dh,
      auth: VALID_SUB.keys.auth,
      label: 'Chrome · Windows',
      now: '2026-12-30T00:01:00Z',
    });
    expect(sub2.id).toBe(sub.id);
    store1.close();

    // Reopen verifies VAPID & subscription persistence
    const store2 = createNotificationStore(dbPath);
    const vapid2 = store2.getOrCreateVapidIdentity(
      'mailto:test@localhost.invalid',
      generateVapidKeys,
      '2026-12-30T00:02:00Z',
    );
    expect(vapid2.publicKey).toBe(vapid1.publicKey);
    expect(store2.listSubscriptions('alice')).toHaveLength(1);

    const send = vi
      .fn<PushTransport['send']>()
      .mockResolvedValueOnce({ kind: 'transient', reason: '503' })
      .mockResolvedValueOnce({ kind: 'delivered' });

    let currentTime = new Date('2026-12-30T00:05:00Z');
    const worker = createDeliveryWorker({
      store: store2,
      transport: { send },
      vapid: vapid2,
      authz: {
        authMode: 'none',
        localUserId: 'alice',
        projectId: () => 'proj-1',
        authorizePrincipal: () =>
          ({
            can: () => true,
            hasCapabilityInAnyScope: () => true,
          }) as never,
      },
      now: () => currentTime,
      random: () => 0,
    });

    try {
      const decision = classifyInteractionNotification({
        sessionId: 's1',
        turnId: 't1',
        interactionId: 'i1',
        kind: 'question',
        specId: 'SPEC-1',
      });

      worker.enqueueAndDeliver('alice', decision);
      // Duplicate enqueue does not create a second delivery
      worker.enqueueAndDeliver('alice', decision);
      await new Promise((r) => setTimeout(r, 20));
      await worker.drainDue();
      expect(send).toHaveBeenCalledTimes(1);

      // Advance time past backoff and drain retry
      currentTime = new Date('2026-12-30T00:06:00Z');
      await worker.drainDue();
      expect(send).toHaveBeenCalledTimes(2);

      // No further deliveries once delivered
      currentTime = new Date('2026-12-30T00:10:00Z');
      await worker.drainDue();
      expect(send).toHaveBeenCalledTimes(2);
    } finally {
      await worker.close();
      store2.close();
    }
  });

  it('emits automation.standing-changed only after store.write() when standing number changes', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'nevo-auto-event-'));
    tempDirs.push(dir);
    const store = createFileAutomationStore(() => dir);
    const bus = createEventBus<SessionEvents & AutomationEvents>({ onFailure: () => undefined });
    const received: { specId: string; number: number }[] = [];
    bus.on('automation.standing-changed', 'test', (event) => {
      received.push(event);
    });

    const record = createAutomationRecord(store, (event) =>
      bus.emit('automation.standing-changed', event),
    );
    const base: StoredAutomation = {
      version: 1,
      specId: 'SPEC-1',
      revision: 1,
      principal: 'trusted-local',
      state: 'on',
      scope: { tasks: ['T1'], specificationSteps: [] },
      started: [],
      specificationReturn: 0,
      standing: { number: 1, kind: 'running', since: '2026-12-30T00:00:00Z' },
      needsYou: [],
      queued: [],
      missing: [],
      progress: { completed: 0, total: 1 },
    };

    await record.set('SPEC-1', () => base);
    await Promise.resolve();
    expect(received).toEqual([{ specId: 'SPEC-1', number: 1 }]);

    // Unchanged write does not emit again
    await record.set('SPEC-1', () => base);
    await Promise.resolve();
    expect(received).toEqual([{ specId: 'SPEC-1', number: 1 }]);

    bus.close();
  });
});

describe('Notifications HTTP API and SW packaging', () => {
  it('returns 404 for missing /sw.js and exposes demo unavailable state', async () => {
    const app = await createRuntimeApp(
      {
        authentication: {
          mode: 'none',
          providers: { password: { enabled: false }, oidc: { instances: {} } },
        } as never,
        server: { host: '127.0.0.1', port: 4318, tls: { enabled: false } },
      },
      {
        dataMode: 'demo',
        webApp: {
          indexHtml: { body: Buffer.from('<html></html>'), contentType: 'text/html' },
          assets: new Map(),
        },
      },
    );

    try {
      const swRes = await app.inject({ method: 'GET', url: '/sw.js' });
      expect(swRes.statusCode).toBe(404);

      const settingsRes = await app.inject({ method: 'GET', url: '/api/notifications/settings' });
      expect(settingsRes.statusCode).toBe(200);
      expect(settingsRes.json()).toMatchObject({
        available: false,
        subscriptions: [],
      });

      const registerRes = await app.inject({
        method: 'PUT',
        url: '/api/notifications/subscriptions',
        payload: VALID_SUB,
      });
      expect(registerRes.statusCode).toBe(503);
    } finally {
      await app.close();
    }
  });
});

describe('Notifications integration, recovery, security, and lifecycle', () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    for (const dir of tempDirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('prevents same browser endpoint from belonging to two principals on account switch', () => {
    const store = createNotificationStore(':memory:');
    try {
      store.upsertSubscription({
        principal: 'alice',
        endpoint: VALID_SUB.endpoint,
        p256dh: VALID_SUB.keys.p256dh,
        auth: VALID_SUB.keys.auth,
        label: 'Edge · Windows',
        now: '2026-12-30T00:00:00Z',
      });
      expect(store.listSubscriptions('alice')).toHaveLength(1);

      store.upsertSubscription({
        principal: 'bob',
        endpoint: VALID_SUB.endpoint,
        p256dh: VALID_SUB.keys.p256dh,
        auth: VALID_SUB.keys.auth,
        label: 'Edge · Windows',
        now: '2026-12-30T00:01:00Z',
      });
      expect(store.listSubscriptions('alice')).toHaveLength(0);
      expect(store.listSubscriptions('bob')).toHaveLength(1);
    } finally {
      store.close();
    }
  });

  it('isolates store initialization failures and waits for in-flight deliveries on shutdown', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'nevo-notif-bad-'));
    tempDirs.push(dir);
    // Create a regular file where the `runtime` directory should be so sqlite open fails.
    writeFileSync(join(dir, 'runtime'), 'not-a-directory');

    const bus = createEventBus<SessionEvents & AutomationEvents>({ onFailure: () => undefined });
    const appBad = Fastify();
    registerSharedContracts(appBad);
    appBad.decorateRequest('authz', null as never);
    appBad.addHook('onRequest', (req, _reply, done) => {
      (req as { authz: unknown }).authz = {
        requireAccess: () => undefined,
        readContext: () => ({ subject: 'alice', policy: {} }),
      };
      done();
    });
    await createNotificationsFeature({
      stateRoot: dir,
      events: bus,
      reconciliationIntervalMs: 25,
      authz: {
        authMode: 'none',
        localUserId: 'alice',
        projectId: () => 'proj-1',
        authorizePrincipal: () => undefined,
      },
      ownsNotifications: () => true,
      getSessionContext: () => Promise.resolve(undefined),
      listPendingInteractions: () => Promise.resolve([]),
      readAutomation: () => Promise.resolve(undefined),
    }).register!(appBad);

    await appBad.ready();
    const res = await appBad.inject({ method: 'GET', url: '/api/notifications/settings' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ available: false });
    await appBad.close();

    // Now test in-flight delivery during shutdown
    const store = createNotificationStore(':memory:');
    store.upsertSubscription({
      principal: 'alice',
      endpoint: VALID_SUB.endpoint,
      p256dh: VALID_SUB.keys.p256dh,
      auth: VALID_SUB.keys.auth,
      label: 'Edge · Windows',
      now: '2026-12-30T00:00:00Z',
    });

    let finishSend!: () => void;
    const sendStarted = new Promise<void>((resolve) => {
      const slowTransport: PushTransport = {
        send: async () => {
          resolve();
          await new Promise<void>((done) => {
            finishSend = done;
          });

          return { kind: 'delivered' };
        },
      };

      const appGood = Fastify();
      registerSharedContracts(appGood);
      void createNotificationsFeature({
        stateRoot: dir,
        store,
        transport: slowTransport,
        events: bus,
        reconciliationIntervalMs: 25,
        authz: {
          authMode: 'none',
          localUserId: 'alice',
          projectId: () => 'proj-1',
          authorizePrincipal: () =>
            ({
              can: () => true,
              hasCapabilityInAnyScope: () => true,
            }) as never,
        },
        ownsNotifications: () => true,
        getSessionContext: (sessionId, turnId) =>
          Promise.resolve({
            sessionId,
            specId: 'SPEC-1',
            turn: {
              turnId: turnId ?? 't1',
              execution: { origin: 'manual', initiator: 'alice' },
            },
            pendingInteractions: [
              { interactionId: 'i1', turnId: turnId ?? 't1', kind: 'question' },
            ],
          }),
        listPendingInteractions: () => Promise.resolve([]),
        readAutomation: () => Promise.resolve(undefined),
      }).register!(appGood);

      void appGood.ready().then(async () => {
        bus.emit('session.turn-asks', { sessionId: 's1', turnId: 't1', specId: 'SPEC-1' });
        await sendStarted;
        const closing = appGood.close();
        finishSend();
        await closing;
      });
    });

    await sendStarted;
    bus.close();
    store.close();
  });

  it('recovers task changes, automation blockers, needsYou, recurring blockers, and redacts limits on retry', async () => {
    const store = createNotificationStore(':memory:');
    store.upsertSubscription({
      principal: 'alice',
      endpoint: VALID_SUB.endpoint,
      p256dh: VALID_SUB.keys.p256dh,
      auth: VALID_SUB.keys.auth,
      label: 'Edge · Windows',
      now: '2026-12-30T00:00:00Z',
    });

    const deliveredPayloads: { title: string; body: string }[] = [];
    let failOnce = true;
    const transport: PushTransport = {
      send: ({ payload }) => {
        if (failOnce) {
          failOnce = false;

          return Promise.resolve({ kind: 'transient', reason: '503' });
        }

        deliveredPayloads.push({ title: payload.title, body: payload.body });

        return Promise.resolve({ kind: 'delivered' });
      },
    };

    let canSeeLimits = true;
    let currentTime = new Date('2026-12-30T09:00:00Z');
    let automationState: {
      specId: string;
      principal: string;
      state: 'on' | 'paused' | 'off' | 'unreadable';
      standing?: {
        number: number;
        kind: 'running' | 'stopped';
        cause?: 'provider-limit';
        since: string;
      };
      needsYou: { taskId: string; cause: 'owner-action' }[];
    } = {
      specId: 'SPEC-1',
      principal: 'alice',
      state: 'on',
      standing: {
        number: 1,
        kind: 'stopped',
        cause: 'provider-limit',
        since: '2026-12-30T09:00:00Z',
      },
      needsYou: [{ taskId: 'T2', cause: 'owner-action' }],
    };

    const bus = createEventBus<SessionEvents & AutomationEvents>({ onFailure: () => undefined });
    const app = Fastify();
    registerSharedContracts(app);
    await createNotificationsFeature({
      stateRoot: ':memory:',
      store,
      transport,
      events: bus,
      now: () => currentTime,
      reconciliationIntervalMs: 25,
      authz: {
        authMode: 'none',
        localUserId: 'alice',
        projectId: () => 'proj-1',
        authorizePrincipal: () =>
          ({
            can: ({ capability }: { capability: string }) =>
              capability === 'session.view-provider-limits' ? canSeeLimits : true,
            hasCapabilityInAnyScope: () => true,
          }) as never,
      },
      ownsNotifications: () => true,
      getSessionContext: () => Promise.resolve(undefined),
      listPendingInteractions: () => Promise.resolve([]),
      listOpenTaskChanges: () =>
        Promise.resolve([
          { specId: 'SPEC-1', attemptId: 'att-1', proposalId: 'prop-1', sessionId: 's1' },
        ]),
      readAutomation: () => Promise.resolve(automationState),
      listAutomationStandings: () => Promise.resolve([automationState]),
    }).register!(app);

    await app.ready();
    await new Promise((r) => setTimeout(r, 30));

    // Revoke provider-limit permission before retry and advance clock
    canSeeLimits = false;
    currentTime = new Date('2026-12-30T09:02:00Z');
    bus.emit('automation.standing-changed', { specId: 'SPEC-1', number: 1 });
    await new Promise((r) => setTimeout(r, 30));

    // Clear blocker (`running`), then trigger recurring blocker at 18:00
    automationState = {
      specId: 'SPEC-1',
      principal: 'alice',
      state: 'on',
      standing: { number: 2, kind: 'running', since: '2026-12-30T10:00:00Z' },
      needsYou: [],
    };
    bus.emit('automation.standing-changed', { specId: 'SPEC-1', number: 2 });
    await new Promise((r) => setTimeout(r, 20));

    currentTime = new Date('2026-12-30T18:00:00Z');
    automationState = {
      specId: 'SPEC-1',
      principal: 'alice',
      state: 'on',
      standing: {
        number: 3,
        kind: 'stopped',
        cause: 'provider-limit',
        since: '2026-12-30T18:00:00Z',
      },
      needsYou: [],
    };
    bus.emit('automation.standing-changed', { specId: 'SPEC-1', number: 3 });
    await new Promise((r) => setTimeout(r, 30));

    // Expect: needsYou (T2), task-change (prop-1), and recurring redacted provider-limit blocker!
    expect(deliveredPayloads.some((p) => p.title === 'Task needs your attention')).toBe(true);
    expect(deliveredPayloads.some((p) => p.title === 'Agent proposes a task change')).toBe(true);
    expect(deliveredPayloads.some((p) => p.title === 'Agent is unavailable')).toBe(true);

    await app.close();
    bus.close();
    store.close();
  });

  it('re-verifies exact subscription ownership before send, preserves unknown relevance, reconciles task-changes in required auth, and records shutdown outcomes', async () => {
    const store = createNotificationStore(':memory:');
    store.upsertSubscription({
      principal: 'alice',
      endpoint: VALID_SUB.endpoint,
      p256dh: VALID_SUB.keys.p256dh,
      auth: VALID_SUB.keys.auth,
      label: 'Edge · Windows',
      now: '2026-12-30T00:00:00Z',
    });

    // 1. Account switch during checkRelevance prevents sending to stale subscription
    let sendCalls = 0;
    const worker1 = createDeliveryWorker({
      store,
      transport: {
        send: () => {
          sendCalls++;

          return Promise.resolve({ kind: 'delivered' });
        },
      },
      vapid: { subject: 'mailto:test@localhost.invalid', ...generateVapidKeys() },
      authz: {
        authMode: 'required',
        projectId: () => 'proj-1',
        authorizePrincipal: () =>
          ({
            can: () => true,
            hasCapabilityInAnyScope: () => true,
          }) as never,
      },
      checkRelevance: () => {
        // Bob registers the same endpoint while relevance check is in flight
        store.upsertSubscription({
          principal: 'bob',
          endpoint: VALID_SUB.endpoint,
          p256dh: VALID_SUB.keys.p256dh,
          auth: VALID_SUB.keys.auth,
          label: 'Edge · Windows',
          now: '2026-12-30T00:01:00Z',
        });

        return Promise.resolve('active');
      },
    });
    const qDecision = classifyInteractionNotification({
      sessionId: 's1',
      turnId: 't1',
      interactionId: 'i-race',
      kind: 'question',
      specId: 'SPEC-1',
    });
    worker1.enqueueAndDeliver('alice', qDecision);
    await new Promise((r) => setTimeout(r, 20));
    await worker1.drainDue();
    expect(sendCalls).toBe(0);
    await worker1.close();

    // 2. 'unknown' relevance does not permanently resolve, and succeeds on next drain
    let relevanceReads = 0;
    let currentTime = new Date('2026-12-30T00:05:00Z');
    const worker2 = createDeliveryWorker({
      store,
      transport: {
        send: () => {
          sendCalls++;

          return Promise.resolve({ kind: 'delivered' });
        },
      },
      vapid: { subject: 'mailto:test@localhost.invalid', ...generateVapidKeys() },
      now: () => currentTime,
      random: () => 0,
      authz: {
        authMode: 'required',
        projectId: () => 'proj-1',
        authorizePrincipal: () =>
          ({
            can: () => true,
            hasCapabilityInAnyScope: () => true,
          }) as never,
      },
      checkRelevance: () => {
        relevanceReads++;

        return Promise.resolve(relevanceReads === 1 ? 'unknown' : 'active');
      },
    });
    const bobDecision = classifyInteractionNotification({
      sessionId: 's2',
      turnId: 't2',
      interactionId: 'i-unknown',
      kind: 'question',
      specId: 'SPEC-1',
    });
    worker2.enqueueAndDeliver('bob', bobDecision);
    await new Promise((r) => setTimeout(r, 20));
    await worker2.drainDue();
    expect(sendCalls).toBe(0);

    currentTime = new Date('2026-12-30T00:06:00Z');
    await worker2.drainDue();
    expect(sendCalls).toBe(1);
    await worker2.close();

    // 3. Authenticated mode reconciliation passes turnId to resolve initiator & records in-flight outcome during shutdown using a controlled promise
    const bus = createEventBus<SessionEvents & AutomationEvents>({ onFailure: () => undefined });
    const deliveredTitles: string[] = [];
    let markSendStarted!: () => void;
    const sendStarted = new Promise<void>((resolve) => {
      markSendStarted = resolve;
    });
    let releaseSend!: () => void;
    const sendGate = new Promise<void>((resolve) => {
      releaseSend = resolve;
    });

    const app = Fastify();
    registerSharedContracts(app);
    await createNotificationsFeature({
      stateRoot: ':memory:',
      store,
      transport: {
        send: async ({ payload, beforeDispatch }) => {
          markSendStarted();
          await sendGate;
          const finalPayload = beforeDispatch ? beforeDispatch() : payload;
          if (!finalPayload) {
            return { kind: 'aborted' };
          }

          deliveredTitles.push(finalPayload.title);

          return { kind: 'delivered' };
        },
      },
      events: bus,
      authz: {
        authMode: 'required',
        projectId: () => 'proj-1',
        authorizePrincipal: () =>
          ({
            can: () => true,
            hasCapabilityInAnyScope: () => true,
          }) as never,
      },
      ownsNotifications: () => true,
      getSessionContext: (sessionId, turnId) =>
        Promise.resolve(
          turnId
            ? {
                sessionId,
                specId: 'SPEC-1',
                turn: { turnId, execution: { origin: 'manual', initiator: 'bob' } },
                pendingInteractions: [],
              }
            : undefined,
        ),
      listPendingInteractions: () => Promise.resolve([]),
      listOpenTaskChanges: () =>
        Promise.resolve([
          {
            specId: 'SPEC-1',
            attemptId: 'att-auth',
            proposalId: 'prop-auth',
            sessionId: 's-auth',
            turnId: 't-auth',
          },
        ]),
      readAutomation: () => Promise.resolve(undefined),
      listAutomationStandings: () => Promise.resolve([]),
    }).register!(app);

    await app.ready();
    await sendStarted;
    const closing = app.close();
    releaseSend();
    await closing;

    expect(deliveredTitles).toContain('Agent proposes a task change');
    // Outcome of in-flight delivery was recorded before store closed
    expect(store.claimDueDeliveries('2099-01-01T00:00:00Z', 10)).toHaveLength(0);

    // 4. Permission revocation during async relevance/DNS checks aborts before HTTP dispatch
    let canView = true;
    let httpDispatched = 0;
    const workerRevoke = createDeliveryWorker({
      store,
      transport: {
        send: ({ payload, beforeDispatch }) => {
          // Simulate revocation during async DNS verification
          canView = false;
          const finalPayload = beforeDispatch ? beforeDispatch() : payload;
          if (!finalPayload) {
            return Promise.resolve({ kind: 'aborted' });
          }

          httpDispatched++;

          return Promise.resolve({ kind: 'delivered' });
        },
      },
      vapid: { subject: 'mailto:test@localhost.invalid', ...generateVapidKeys() },
      authz: {
        authMode: 'required',
        projectId: () => 'proj-1',
        authorizePrincipal: () =>
          ({
            can: () => canView,
            hasCapabilityInAnyScope: () => canView,
          }) as never,
      },
      checkRelevance: () => Promise.resolve('active'),
    });
    workerRevoke.enqueueAndDeliver(
      'bob',
      classifyInteractionNotification({
        sessionId: 's-rev',
        turnId: 't-rev',
        interactionId: 'i-rev',
        kind: 'question',
        specId: 'SPEC-1',
      }),
    );
    await new Promise((r) => setTimeout(r, 20));
    await workerRevoke.drainDue();
    expect(httpDispatched).toBe(0);
    await workerRevoke.close();

    // 5. Recurring needsYou within TTL of previous notification sends again after clearing
    canView = true;
    const needTitles: string[] = [];
    const needBus = createEventBus<SessionEvents & AutomationEvents>({
      onFailure: () => undefined,
    });
    let needTime = new Date('2026-12-30T12:00:00Z');
    let needSnapshot: {
      specId: string;
      principal: string;
      state: 'on';
      standing: { number: number; kind: 'running'; since: string };
      needsYou: { taskId: string; cause: 'owner-action' }[];
    } = {
      specId: 'SPEC-NEED',
      principal: 'bob',
      state: 'on',
      standing: { number: 1, kind: 'running', since: '2026-12-30T12:00:00Z' },
      needsYou: [{ taskId: 'T-REC', cause: 'owner-action' }],
    };

    const appNeed = Fastify();
    registerSharedContracts(appNeed);
    await createNotificationsFeature({
      stateRoot: ':memory:',
      store,
      transport: {
        send: ({ payload, beforeDispatch }) => {
          const finalPayload = beforeDispatch ? beforeDispatch() : payload;
          if (!finalPayload) {
            return Promise.resolve({ kind: 'aborted' });
          }

          needTitles.push(finalPayload.title);

          return Promise.resolve({ kind: 'delivered' });
        },
      },
      events: needBus,
      now: () => needTime,
      authz: {
        authMode: 'required',
        projectId: () => 'proj-1',
        authorizePrincipal: () =>
          ({
            can: () => true,
            hasCapabilityInAnyScope: () => true,
          }) as never,
      },
      ownsNotifications: () => true,
      getSessionContext: () => Promise.resolve(undefined),
      listPendingInteractions: () => Promise.resolve([]),
      readAutomation: () => Promise.resolve(needSnapshot),
      listAutomationStandings: () => Promise.resolve([]),
    }).register!(appNeed);

    await appNeed.ready();
    needBus.emit('automation.standing-changed', { specId: 'SPEC-NEED', number: 1 });
    await new Promise((r) => setTimeout(r, 25));

    // Clear needsYou, then recur 10 minutes later (still within 1h TTL)
    needTime = new Date('2026-12-30T12:05:00Z');
    needSnapshot = {
      ...needSnapshot,
      standing: { number: 2, kind: 'running', since: '2026-12-30T12:05:00Z' },
      needsYou: [],
    };
    needBus.emit('automation.standing-changed', { specId: 'SPEC-NEED', number: 2 });
    await new Promise((r) => setTimeout(r, 20));

    needTime = new Date('2026-12-30T12:10:00Z');
    needSnapshot = {
      ...needSnapshot,
      standing: { number: 3, kind: 'running', since: '2026-12-30T12:10:00Z' },
      needsYou: [{ taskId: 'T-REC', cause: 'owner-action' }],
    };
    needBus.emit('automation.standing-changed', { specId: 'SPEC-NEED', number: 3 });
    await new Promise((r) => setTimeout(r, 25));

    expect(needTitles.filter((t) => t === 'Task needs your attention')).toHaveLength(2);

    await appNeed.close();
    needBus.close();
    bus.close();
    store.close();
  });
});
