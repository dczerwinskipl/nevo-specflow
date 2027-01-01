import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { sessionValidators, SessionLimits } from '@nevo/specflow-contracts/sessions';
import { afterEach, describe, expect, it } from 'vitest';
import type {
  SessionSnapshot,
  ContentPage,
  HistoryPage,
  WorkPage,
  ActionPage,
  ProviderDescriptor,
} from '@nevo/specflow-contracts/sessions';
import type { FastifyRequest } from 'fastify';
import { openSessionStore, type SessionStore } from './store';
import { UNCERTAIN_DELIVERY } from './brief-deliveries';
import type { SnapshotSource, StartAdmission, DriverFact } from './protocol';
import { validateDriverFact } from '../providers/facts';
import { effective } from '../http/projection';
import { claudeLoss } from '../providers/claude/operation';

let store: SessionStore | undefined;
let directory = '';
afterEach(async () => {
  await store?.close();
  store = undefined;
  if (directory) {
    await rm(directory, { recursive: true, force: true });
  }
});
async function create(providerId = 'mock') {
  directory = await mkdtemp(join(tmpdir(), 'nevo-sessions-'));
  store = await openSessionStore({ directory, projectId: 'project' });
  const input = { requestId: randomUUID(), providerId, mode: 'read-only' as const };
  const session = await store.call<{ sessionId: string }>({ op: 'create', actor: 'user', input });

  return { ...session, input };
}

async function snap(sessionId: string): Promise<SessionSnapshot> {
  return (await store!.call<SnapshotSource>({ op: 'snapshot', sessionId, actor: 'user' })).snapshot;
}

describe('durable Session store', () => {
  it.each(['before-input', 'after-result'] as const)(
    'binds provider-assigned identity before dispatch and preserves it across restart: %s',
    async (cut) => {
      const { sessionId } = await create('controlled');
      const native = {
        nativeWorkspace: directory,
        nativeScope: 'account',
        nativeWorkspaceIdentity: 'a'.repeat(64),
        nativeContextMode: 'provider-assigned' as const,
      };
      const admitted = await store!.call<StartAdmission>({
        op: 'start',
        actor: 'user',
        sessionId,
        ...native,
        input: { requestId: randomUUID(), message: 'First' },
      });
      const dispatch = {
        op: 'dispatch-intent' as const,
        sessionId,
        turnId: admitted.turnId,
        invocationId: admitted.invocationId,
      };
      await expect(store!.call(dispatch)).rejects.toMatchObject({
        code: 'SESSION_RECOVERY_REQUIRED',
      });
      const providerSessionId = 'thread-' + randomUUID();
      await store!.call({
        ...dispatch,
        op: 'fact',
        driverSeq: 1,
        fact: { kind: 'correlation', providerSessionId },
      });
      if (cut === 'after-result') {
        await store!.call(dispatch);
        await store!.call({
          op: 'fact',
          sessionId,
          turnId: admitted.turnId,
          invocationId: admitted.invocationId,
          driverSeq: 2,
          fact: { kind: 'outcome', outcome: 'completed' },
        });
      }

      await store!.close();
      store = await openSessionStore({ directory, projectId: 'project' });
      const resumed = await store.call<StartAdmission>({
        op: 'start',
        actor: 'user',
        sessionId,
        ...native,
        input: { requestId: randomUUID(), message: 'Continue' },
      });
      expect(resumed.providerContext).toMatchObject({
        nativeSessionId: providerSessionId,
        resume: true,
        scope: 'account',
      });
      await expect(
        store.call({
          op: 'fact',
          sessionId,
          turnId: resumed.turnId,
          invocationId: resumed.invocationId,
          driverSeq: 1,
          fact: { kind: 'correlation', providerSessionId: 'replacement-' + randomUUID() },
        }),
      ).rejects.toMatchObject({ code: 'SESSION_RECOVERY_REQUIRED' });
      await store.call({
        op: 'fact',
        sessionId,
        turnId: resumed.turnId,
        invocationId: resumed.invocationId,
        driverSeq: 1,
        fact: { kind: 'correlation', providerSessionId },
      });
    },
  );
  it.each(['expired', 'terminal'] as const)(
    'does not revive %s interaction Work after a late delivery receipt',
    async (state) => {
      const { sessionId } = await create();
      const admitted = await store!.call<StartAdmission>({
        op: 'start',
        actor: 'user',
        sessionId,
        input: { requestId: randomUUID(), message: 'Question' },
      });
      const fact = (driverSeq: number, value: DriverFact) =>
        store!.call({ op: 'fact', sessionId, ...admitted, driverSeq, fact: value });
      await fact(1, {
        kind: 'work-open',
        key: 'question',
        workKind: 'interaction',
        title: 'Question',
      });
      await fact(2, {
        kind: 'interaction',
        key: 'question',
        interaction: { kind: 'question', prompt: 'Continue?', allowText: true },
      });
      const interactionId = (await snap(sessionId)).interaction!.interactionId;
      const input = {
        requestId: randomUUID(),
        kind: 'question' as const,
        answer: { optionIds: [], text: 'Yes' },
      };
      await store!.call({ op: 'respond', sessionId, actor: 'user', interactionId, input });
      await fact(
        3,
        state === 'expired'
          ? { kind: 'interaction-expired', key: 'question' }
          : { kind: 'outcome', outcome: 'cancelled' },
      );
      await store!.call({
        op: 'response-delivered',
        sessionId,
        turnId: admitted.turnId,
        invocationId: admitted.invocationId,
        nativeKeys: ['question'],
      });
      const work = await store!.call<WorkPage>({
        op: 'work',
        sessionId,
        turnId: admitted.turnId,
        actor: 'user',
        limit: 40,
      });
      expect(work.items[0]?.state).toBe(state === 'expired' ? 'expired' : 'cancelled');
      expect(
        await store!.call({ op: 'respond', sessionId, actor: 'user', interactionId, input }),
      ).toMatchObject({ fresh: false });
    },
  );
  it('reconciles only an unpassed native dispatch barrier and preserves idempotency and affinity', async () => {
    const { sessionId } = await create('claude');
    const input = { requestId: randomUUID(), message: 'Never dispatched' };
    const command = {
      op: 'start' as const,
      actor: 'user',
      sessionId,
      input,
      nativeWorkspace: join(directory, 'workspace'),
      nativeScope: 'account-a',
    };
    const admitted = await store!.call<StartAdmission>(command);
    await store!.call({
      op: 'fact',
      sessionId,
      ...admitted,
      driverSeq: 1,
      fact: { kind: 'correlation', providerSessionId: admitted.providerContext!.nativeSessionId },
    });
    await store!.close();
    store = await openSessionStore({ directory, projectId: 'project' });
    expect((await snap(sessionId)).activeTurn).toBeUndefined();
    expect((await snap(sessionId)).entries.at(-1)?.text.text).toBe('interrupted');
    expect(await store.call<StartAdmission>(command)).toMatchObject({
      turnId: admitted.turnId,
      fresh: false,
    });
    await expect(
      store.call({
        ...command,
        nativeScope: 'account-b',
        input: { ...input, requestId: randomUUID() },
      }),
    ).rejects.toMatchObject({ code: 'SESSION_RECOVERY_REQUIRED' });
    await expect(
      store.call({
        ...command,
        nativeWorkspace: join(directory, 'other'),
        input: { ...input, requestId: randomUUID() },
      }),
    ).rejects.toMatchObject({ code: 'SESSION_RECOVERY_REQUIRED' });
    const next = await store.call<StartAdmission>({
      ...command,
      input: { requestId: randomUUID(), message: 'New intent' },
    });
    expect(next.providerContext).toEqual({ ...admitted.providerContext, resume: true });
  });
  it('notifies only committed outbox changes and keeps a terminal fact under read saturation', async () => {
    const { sessionId } = await create();
    let changes = 0;
    const unsubscribe = store!.subscribe(sessionId, () => {
      changes++;
    });
    const start = await store!.call<StartAdmission>({
      op: 'start',
      actor: 'user',
      sessionId,
      input: { requestId: randomUUID(), message: 'Start' },
    });
    expect(changes).toBe(1);
    const reads = Array.from({ length: 80 }, () =>
      store!.call({ op: 'snapshot', sessionId, actor: 'user' }),
    );
    const settledReads = Promise.allSettled(reads);
    await store!.call({
      op: 'fact',
      sessionId,
      ...start,
      driverSeq: 1,
      fact: { kind: 'outcome', outcome: 'completed' },
    });
    expect((await settledReads).some((result) => result.status === 'rejected')).toBe(true);
    expect(changes).toBe(2);
    expect((await snap(sessionId)).entries.at(-1)?.text.text).toBe('completed');
    await expect(
      store!.call({
        op: 'fact',
        sessionId,
        ...start,
        driverSeq: 99,
        fact: { kind: 'outcome', outcome: 'failed' },
      }),
    ).resolves.toBe(false);
    expect(changes).toBe(2);
    unsubscribe();
  });
  it('persists native admission and resumes the confirmed context across Runtime restart, scoped to workspace and account', async () => {
    const { sessionId } = await create('claude');
    const nativeWorkspace = join(directory, 'workspace');
    const start = await store!.call<StartAdmission>({
      op: 'start',
      actor: 'user',
      sessionId,
      nativeWorkspace,
      nativeScope: 'account-a',
      input: { requestId: randomUUID(), message: 'First' },
    });
    expect(start.providerContext).toMatchObject({ resume: false, scope: 'account-a' });
    const nativeSessionId = start.providerContext!.nativeSessionId;
    await store!.call({
      op: 'dispatch-intent',
      sessionId,
      turnId: start.turnId,
      invocationId: start.invocationId,
    });
    await expect(
      store!.call({
        op: 'dispatch-intent',
        sessionId,
        turnId: start.turnId,
        invocationId: start.invocationId,
      }),
    ).rejects.toMatchObject({ code: 'SESSION_RECOVERY_REQUIRED' });
    await store!.call({
      op: 'fact',
      sessionId,
      ...start,
      driverSeq: 1,
      fact: { kind: 'correlation', providerSessionId: nativeSessionId },
    });
    await store!.call({
      op: 'fact',
      sessionId,
      ...start,
      driverSeq: 2,
      fact: { kind: 'outcome', outcome: 'completed' },
    });
    await store!.close();
    store = await openSessionStore({ directory, projectId: 'project' });
    const next = await store.call<StartAdmission>({
      op: 'start',
      actor: 'user',
      sessionId,
      nativeWorkspace,
      nativeScope: 'account-a',
      input: { requestId: randomUUID(), message: 'Second' },
    });
    expect(next.providerContext).toEqual({ nativeSessionId, resume: true, scope: 'account-a' });
    const snapshot = JSON.stringify(await snap(sessionId));
    expect(snapshot).not.toContain(nativeSessionId);
    expect(snapshot).not.toContain('account-a');
    await store.call({
      op: 'fact',
      sessionId,
      ...next,
      driverSeq: 1,
      fact: { kind: 'outcome', outcome: 'completed' },
    });
    for (const change of [
      { nativeWorkspace: join(directory, 'other'), nativeScope: 'account-a' },
      { nativeWorkspace, nativeScope: 'account-b' },
    ]) {
      await expect(
        store.call({
          op: 'start',
          actor: 'user',
          sessionId,
          ...change,
          input: { requestId: randomUUID(), message: 'Unsafe resume' },
        }),
      ).rejects.toMatchObject({ code: 'SESSION_RECOVERY_REQUIRED' });
    }
  });
  it('never resumes or rebinds an unconfirmed native dispatch; once its Turn settled, the next Turn starts a new context', async () => {
    const { sessionId } = await create('claude');
    const nativeWorkspace = join(directory, 'workspace');
    const start = await store!.call<StartAdmission>({
      op: 'start',
      actor: 'user',
      sessionId,
      nativeWorkspace,
      nativeScope: 'account',
      input: { requestId: randomUUID(), message: 'First' },
    });
    await store!.call({
      op: 'dispatch-intent',
      sessionId,
      turnId: start.turnId,
      invocationId: start.invocationId,
    });
    await expect(
      store!.call({
        op: 'fact',
        sessionId,
        ...start,
        driverSeq: 1,
        fact: { kind: 'correlation', providerSessionId: randomUUID() },
      }),
    ).rejects.toMatchObject({ code: 'SESSION_RECOVERY_REQUIRED' });
    const next = {
      op: 'start' as const,
      actor: 'user',
      sessionId,
      nativeWorkspace,
      nativeScope: 'account',
    };
    // While the dispatched Turn is unsettled its process may run: no second Turn.
    await expect(
      store!.call({ ...next, input: { requestId: randomUUID(), message: 'Too early' } }),
    ).rejects.toMatchObject({ code: 'TURN_CONFLICT' });
    await store!.call({
      op: 'fact',
      sessionId,
      ...start,
      driverSeq: 1,
      fact: { kind: 'outcome', outcome: 'failed' },
    });
    const second = await store!.call<StartAdmission>({
      ...next,
      input: { requestId: randomUUID(), message: 'Next message' },
    });
    expect(second.providerContext).toMatchObject({ resume: false, scope: 'account' });
    expect(second.providerContext!.nativeSessionId).not.toBe(
      start.providerContext!.nativeSessionId,
    );
  });
  it('marks commentary SpecFlow wrote as a notice and refuses a notice on any other channel', async () => {
    const { sessionId } = await create();
    const start = await store!.call<StartAdmission>({
      op: 'start',
      actor: 'user',
      sessionId,
      input: { requestId: randomUUID(), message: 'Notice' },
    });
    const facts: DriverFact[] = [
      { kind: 'text', key: 'agent', channel: 'commentary', text: 'Agent words.' },
      {
        kind: 'text',
        key: 'provider-error',
        channel: 'commentary',
        text: 'SpecFlow stopped the process.',
        notice: 'error',
      },
    ];
    for (const [index, fact] of facts.entries()) {
      validateDriverFact(fact);
      await store!.call({ op: 'fact', sessionId, ...start, driverSeq: index + 1, fact });
    }

    const entries = (await snap(sessionId)).entries.filter((entry) => entry.kind === 'commentary');
    expect(entries.map((entry) => entry.notice)).toEqual([undefined, { severity: 'error' }]);
    expect(sessionValidators.snapshot(await snap(sessionId))).toBe(true);
    expect(() =>
      validateDriverFact({
        kind: 'text',
        key: 'answer',
        channel: 'answer',
        text: 'Not a notice.',
        notice: 'info',
      }),
    ).toThrow('Only commentary');
  });
  it('names tool Work by its first action and keeps the first failure for its row', async () => {
    const { sessionId } = await create();
    const start = await store!.call<StartAdmission>({
      op: 'start',
      actor: 'user',
      sessionId,
      input: { requestId: randomUUID(), message: 'Tools' },
    });
    let driverSeq = 0;
    const emit = (fact: DriverFact) => {
      validateDriverFact(fact);

      return store!.call({ op: 'fact', sessionId, ...start, driverSeq: ++driverSeq, fact });
    };

    await emit({ kind: 'work-open', key: 'note', workKind: 'commentary', title: 'Commentary' });
    await emit({
      kind: 'text',
      key: 'note',
      channel: 'commentary',
      text: 'I will use a scratch dir.',
    });
    await emit({ kind: 'work-update', key: 'note', state: 'completed' });
    await emit({ kind: 'work-open', key: 'tools', workKind: 'tool', title: 'Write' });
    for (const [key, subject] of [
      ['a', 'dummy/job.sh'],
      ['b', 'dummy/test.sh'],
    ] as const) {
      await emit({
        kind: 'action-open',
        key,
        parentKey: 'tools',
        title: 'Write',
        operation: 'write',
        subject,
      });
    }

    await emit({ kind: 'action-update', key: 'a', state: 'completed' });
    await emit({
      kind: 'action-update',
      key: 'b',
      state: 'failed',
      error: { code: 'TOOL_FAILED', message: 'File has not been read yet: dummy/test.sh' },
    });
    const work = await store!.call<WorkPage>({
      op: 'work',
      sessionId,
      turnId: start.turnId,
      actor: 'user',
      limit: 40,
    });
    expect(sessionValidators.work(work)).toBe(true);
    // The narration reads as its words, not its kind.
    expect(work.items[0]!.title.text).toBe('I will use a scratch dir.');
    expect(work.items[1]).toMatchObject({
      operation: 'write',
      subject: 'dummy/job.sh',
      failure: { subject: 'dummy/test.sh', message: 'File has not been read yet: dummy/test.sh' },
    });
    const actions = await store!.call<ActionPage>({
      op: 'actions',
      sessionId,
      workId: work.items[1]!.workId,
      actor: 'user',
      limit: 40,
    });
    expect(actions.items.map((action) => [action.subject, action.error?.code])).toEqual([
      ['dummy/job.sh', undefined],
      ['dummy/test.sh', 'TOOL_FAILED'],
    ]);
  });
  it('names Claude Work recorded before subjects from what was stored', async () => {
    const { sessionId } = await create('claude');
    const workspace = join(directory, 'workspace');
    const start = await store!.call<StartAdmission>({
      op: 'start',
      actor: 'user',
      sessionId,
      nativeWorkspace: workspace,
      nativeScope: 'account',
      input: { requestId: randomUUID(), message: 'Old turn' },
    });
    let driverSeq = 0;
    const emit = (fact: DriverFact) =>
      store!.call({ op: 'fact', sessionId, ...start, driverSeq: ++driverSeq, fact });
    // Exactly what the adapter recorded before subjects existed.
    await emit({ kind: 'work-open', key: 'tools', workKind: 'tool', title: 'Claude tools' });
    for (const [key, name] of [
      ['a', 'job.sh'],
      ['b', 'test.sh'],
    ] as const) {
      await emit({
        kind: 'action-open',
        key,
        parentKey: 'tools',
        title: 'Write',
        operation: 'write',
      });
      await emit({
        kind: 'text',
        key,
        channel: 'tool-input',
        text: JSON.stringify({ file_path: join(workspace, 'dummy', name), content: 'x' }),
      });
    }

    await emit({ kind: 'action-update', key: 'a', state: 'completed' });
    await emit({
      kind: 'text',
      key: 'b',
      channel: 'tool-output',
      text: '<tool_use_error>File has not been read yet.</tool_use_error>',
    });
    await emit({ kind: 'action-update', key: 'b', state: 'failed' });
    await emit({ kind: 'work-update', key: 'tools', state: 'failed' });
    await emit({
      kind: 'work-open',
      key: 'note',
      workKind: 'commentary',
      title: 'Claude commentary',
    });
    await emit({
      kind: 'text',
      key: 'note',
      channel: 'commentary',
      text: 'I will use a scratch dir.',
    });
    await emit({ kind: 'work-update', key: 'note', state: 'completed' });
    await emit({
      kind: 'work-open',
      key: 'ask',
      workKind: 'interaction',
      title: 'Claude permission',
    });
    await emit({
      kind: 'interaction',
      key: 'ask',
      interaction: {
        kind: 'permission',
        prompt: 'Allow this command once?',
        actionSummary: 'Run command:\nrm -rf dummy',
      },
    });

    const work = await store!.call<WorkPage>({
      op: 'work',
      sessionId,
      turnId: start.turnId,
      actor: 'user',
      limit: 40,
    });
    expect(sessionValidators.work(work)).toBe(true);
    expect(work.items.map((item) => [item.title.text, item.operation, item.subject])).toEqual([
      ['Write', 'write', 'dummy/job.sh'],
      ['I will use a scratch dir.', undefined, undefined],
      ['Bash', 'command', 'rm -rf dummy'],
    ]);
    expect(work.items[0]!.failure).toEqual({
      subject: 'dummy/test.sh',
      message: 'File has not been read yet.',
    });
    const actions = await store!.call<ActionPage>({
      op: 'actions',
      sessionId,
      workId: work.items[0]!.workId,
      actor: 'user',
      limit: 40,
    });
    expect(actions.items.map((item) => item.subject)).toEqual(['dummy/job.sh', 'dummy/test.sh']);
  });
  it('infers an old permission decision from its tool call, never from nothing', async () => {
    const { sessionId } = await create('claude');
    const workspace = join(directory, 'workspace');
    const start = await store!.call<StartAdmission>({
      op: 'start',
      actor: 'user',
      sessionId,
      nativeWorkspace: workspace,
      nativeScope: 'account',
      input: { requestId: randomUUID(), message: 'Old permission' },
    });
    let driverSeq = 0;
    const emit = (fact: DriverFact) =>
      store!.call({ op: 'fact', sessionId, ...start, driverSeq: ++driverSeq, fact });
    await emit({ kind: 'work-open', key: 'tools', workKind: 'tool', title: 'Claude tools' });
    await emit({ kind: 'action-open', key: 'a', parentKey: 'tools', title: 'Bash' });
    await emit({
      kind: 'text',
      key: 'a',
      channel: 'tool-input',
      text: JSON.stringify({ command: 'mkdir -p scratch' }),
    });
    await emit({
      kind: 'work-open',
      key: 'ask',
      workKind: 'interaction',
      title: 'Claude permission',
    });
    await emit({
      kind: 'interaction',
      key: 'ask',
      interaction: {
        kind: 'permission',
        prompt: 'Allow?',
        actionSummary: ['Run command:', 'mkdir -p scratch'].join(String.fromCharCode(10)),
      },
    });
    const read = async () =>
      (
        await store!.call<WorkPage>({
          op: 'work',
          sessionId,
          turnId: start.turnId,
          actor: 'user',
          limit: 40,
        })
      ).items[1]!;
    // Still pending: waiting, no decision invented.
    expect((await read()).decision).toBeUndefined();
    await emit({ kind: 'work-update', key: 'ask', state: 'completed' });
    expect((await read()).decision).toBeUndefined();
    // The same call ran to completion: it was allowed.
    await emit({ kind: 'action-update', key: 'a', state: 'completed' });
    expect(await read()).toMatchObject({ decision: 'allowed', subject: 'mkdir -p scratch' });
  });
  it('projects and delivers a large four-question set beyond the single-event budget', async () => {
    const { sessionId } = await create();
    const start = await store!.call<StartAdmission>({
      op: 'start',
      actor: 'user',
      sessionId,
      input: { requestId: randomUUID(), message: 'Ask me' },
    });
    const emit = (driverSeq: number, fact: DriverFact) =>
      store!.call({ op: 'fact', sessionId, ...start, driverSeq, fact });
    await emit(1, { kind: 'work-open', key: 'q', workKind: 'interaction', title: 'Question' });
    const before = (await snap(sessionId)).eventSeq;
    const item = {
      prompt: 'Choose',
      allowText: true,
      options: Array.from({ length: 20 }, (_, index) => ({
        id: String(index),
        label: 'x'.repeat(510) + index,
        description: 'y'.repeat(550),
      })),
    };
    const fact: DriverFact = {
      kind: 'interaction',
      key: 'q',
      interaction: { kind: 'question', ...item, additionalQuestions: [item, item, item] },
    };
    validateDriverFact(fact);
    expect(Buffer.byteLength(JSON.stringify(fact))).toBeGreaterThan(SessionLimits.eventBytes);
    await emit(2, fact);
    const snapshot = await snap(sessionId);
    expect(sessionValidators.snapshot(snapshot)).toBe(true);
    const { events } = await store!.call<{ events: unknown[] }>({
      op: 'events',
      sessionId,
      after: before,
    });
    expect(events.at(-1)).toMatchObject({
      changes: { projection: { interaction: snapshot.interaction } },
    });
    const answer = { optionIds: ['0'], text: '\0'.repeat(16384) };
    await store!.call({
      op: 'respond',
      actor: 'user',
      sessionId,
      interactionId: snapshot.interaction!.interactionId,
      input: {
        requestId: randomUUID(),
        kind: 'question',
        answer,
        additionalAnswers: [answer, answer, answer],
      },
    });
    await store!.call({
      op: 'response-delivered',
      sessionId,
      turnId: start.turnId,
      invocationId: start.invocationId,
      nativeKeys: ['q'],
    });
    const work = await store!.call<WorkPage>({
      op: 'work',
      sessionId,
      turnId: start.turnId,
      actor: 'user',
      limit: 40,
    });
    expect(work.items[0]?.state).toBe('completed');
    expect(work.items[0]?.additionalQuestions).toHaveLength(3);
  });
  it('admits a question set exactly once with ordered snapshot, event and Work history', async () => {
    const { sessionId } = await create();
    const start = await store!.call<StartAdmission>({
      op: 'start',
      actor: 'user',
      sessionId,
      input: { requestId: randomUUID(), message: 'Ask me' },
    });
    const emit = (driverSeq: number, fact: DriverFact) =>
      store!.call({ op: 'fact', sessionId, ...start, driverSeq, fact });
    await emit(1, { kind: 'work-open', key: 'q', workKind: 'interaction', title: 'Question' });
    const before = (await snap(sessionId)).eventSeq;
    const additionalQuestions = [
      {
        prompt: 'Scope?',
        allowText: false,
        options: [
          { id: 'a', label: 'One' },
          { id: 'b', label: 'Two' },
        ],
        maxSelections: 2,
      },
      { prompt: 'Reason?', allowText: true },
      { prompt: 'Notes?', allowText: true },
    ];
    await emit(2, {
      kind: 'interaction',
      key: 'q',
      interaction: { kind: 'question', prompt: 'Plan?', allowText: true, additionalQuestions },
    });
    const snapshot = await snap(sessionId);
    expect(sessionValidators.snapshot(snapshot)).toBe(true);
    expect(snapshot.interaction).toMatchObject({ additionalQuestions });
    const { events } = await store!.call<{ events: unknown[] }>({
      op: 'events',
      sessionId,
      after: before,
    });
    expect(events.every((event) => sessionValidators.event(event))).toBe(true);
    expect(events.at(-1)).toMatchObject({
      changes: { projection: { interaction: snapshot.interaction } },
    });
    const command = {
      op: 'respond' as const,
      actor: 'user',
      sessionId,
      interactionId: snapshot.interaction!.interactionId,
    };
    const first = {
      requestId: randomUUID(),
      kind: 'question' as const,
      answer: { optionIds: [], text: 'Start' },
    };
    const more = [
      { optionIds: ['b', 'a'] },
      { optionIds: [], text: 'Safe' },
      { optionIds: [], text: 'Done' },
    ];
    for (const input of [
      first,
      { ...first, additionalAnswers: more.slice(1) },
      { ...first, additionalAnswers: [{ optionIds: ['a'], text: 'No' }, ...more.slice(1)] },
    ]) {
      await expect(store!.call({ ...command, input })).rejects.toMatchObject({
        code: 'INTERACTION_RESPONSE_INVALID',
      });
      expect((await snap(sessionId)).interaction).toEqual(snapshot.interaction);
    }

    const input = { ...first, additionalAnswers: more };
    await expect(store!.call({ ...command, input })).resolves.toMatchObject({ fresh: true });
    await expect(store!.call({ ...command, input })).resolves.toMatchObject({ fresh: false });
    await expect(
      store!.call({ ...command, input: { ...input, additionalAnswers: more.slice(1) } }),
    ).rejects.toMatchObject({ code: 'IDEMPOTENCY_CONFLICT' });
    expect((await snap(sessionId)).interaction).toBeUndefined();
    const work = await store!.call<WorkPage>({
      op: 'work',
      sessionId,
      turnId: start.turnId,
      actor: 'user',
      limit: 40,
    });
    expect(sessionValidators.work(work)).toBe(true);
    expect(work.items[0]?.additionalQuestions?.map((q) => q.answer)).toEqual(more);
    await expect(
      store!.call({ op: 'undelivered-answers', sessionId, turnId: start.turnId }),
    ).resolves.toEqual([work.items[0]!.question, ...work.items[0]!.additionalQuestions!]);
  });
  it('records the answered question with the chosen option and the free text on its Work', async () => {
    const { sessionId } = await create();
    const start = await store!.call<StartAdmission>({
      op: 'start',
      actor: 'user',
      sessionId,
      input: { requestId: randomUUID(), message: 'Ask me' },
    });
    let driverSeq = 0;
    const emit = (fact: DriverFact) =>
      store!.call({ op: 'fact', sessionId, ...start, driverSeq: ++driverSeq, fact });
    await emit({ kind: 'work-open', key: 'q', workKind: 'interaction', title: 'Question' });
    await emit({
      kind: 'interaction',
      key: 'q',
      interaction: {
        kind: 'question',
        header: 'Scope',
        prompt: 'Which batches?\n\nSelect one option or enter your answer.',
        allowText: true,
        maxSelections: 1,
        options: [
          { id: 'a', label: 'All' },
          { id: 'b', label: 'Some' },
        ],
      },
    });
    const read = async () =>
      (
        await store!.call<WorkPage>({
          op: 'work',
          sessionId,
          turnId: start.turnId,
          actor: 'user',
          limit: 40,
        })
      ).items[0]!;
    expect((await read()).question).toBeUndefined();
    await store!.call({
      op: 'respond',
      actor: 'user',
      sessionId,
      interactionId: (await snap(sessionId)).interaction!.interactionId,
      input: {
        requestId: randomUUID(),
        kind: 'question',
        answer: { optionIds: ['a'], text: 'Sessions last' },
      },
    });
    expect((await read()).question).toEqual({
      header: 'Scope',
      text: 'Which batches?',
      options: [
        { id: 'a', label: 'All' },
        { id: 'b', label: 'Some' },
      ],
      answer: { optionIds: ['a'], text: 'Sessions last' },
    });
    // Answered, not delivered yet: what a continuation carries if the Turn ends now.
    const undelivered = () =>
      store!.call({ op: 'undelivered-answers', sessionId, turnId: start.turnId });
    await expect(undelivered()).resolves.toEqual([(await read()).question]);
    await store!.call({
      op: 'response-delivered',
      sessionId,
      turnId: start.turnId,
      invocationId: start.invocationId,
      nativeKeys: ['q'],
    });
    await expect(undelivered()).resolves.toEqual([]);
  });
  it('keeps an answer the Turn never delivered once the Turn is settled interrupted', async () => {
    const { sessionId } = await create();
    const start = await store!.call<StartAdmission>({
      op: 'start',
      actor: 'user',
      sessionId,
      input: { requestId: randomUUID(), message: 'Ask me' },
    });
    let driverSeq = 0;
    const emit = (fact: DriverFact) =>
      store!.call({ op: 'fact', sessionId, ...start, driverSeq: ++driverSeq, fact });
    await emit({ kind: 'work-open', key: 'q', workKind: 'interaction', title: 'Question' });
    await emit({
      kind: 'interaction',
      key: 'q',
      interaction: {
        kind: 'question',
        prompt: 'Which batches?',
        allowText: true,
        maxSelections: 1,
        options: [{ id: 'a', label: 'All' }],
      },
    });
    await store!.call({
      op: 'respond',
      actor: 'user',
      sessionId,
      interactionId: (await snap(sessionId)).interaction!.interactionId,
      input: { requestId: randomUUID(), kind: 'question', answer: { optionIds: ['a'] } },
    });
    // The Runtime stopped before the native batch was answered: no response-delivered.
    await emit({ kind: 'outcome', outcome: 'interrupted' });
    expect((await snap(sessionId)).activeTurn).toBeUndefined();

    await expect(
      store!.call({ op: 'undelivered-answers', sessionId, turnId: start.turnId }),
    ).resolves.toEqual([
      {
        text: 'Which batches?',
        options: [{ id: 'a', label: 'All' }],
        answer: { optionIds: ['a'] },
      },
    ]);
  });
  it('after SpecFlow stopped the agent for a refused frame, Continue is offered and carries the answers', async () => {
    const { sessionId } = await create();
    const start = await store!.call<StartAdmission>({
      op: 'start',
      actor: 'user',
      sessionId,
      input: { requestId: randomUUID(), message: 'Ask me' },
    });
    let driverSeq = 0;
    const emit = (fact: DriverFact) =>
      store!.call({ op: 'fact', sessionId, ...start, driverSeq: ++driverSeq, fact });
    await emit({ kind: 'work-open', key: 'q', workKind: 'interaction', title: 'Question' });
    await emit({
      kind: 'interaction',
      key: 'q',
      interaction: {
        kind: 'question',
        prompt: 'Which batches?',
        allowText: true,
        maxSelections: 1,
        options: [{ id: 'a', label: 'All' }],
      },
    });
    await store!.call({
      op: 'respond',
      actor: 'user',
      sessionId,
      interactionId: (await snap(sessionId)).interaction!.interactionId,
      input: { requestId: randomUUID(), kind: 'question', answer: { optionIds: ['a'] } },
    });
    // Claude's refusal as the Claude operation settles it once the process tree is proven
    // stopped (D7): an error notice, then interrupted, not lost; the answer was never delivered.
    const refused =
      claudeLoss.rejected +
      ' It answered a control request SpecFlow did not send or no longer waits for.';
    await emit({
      kind: 'text',
      key: 'provider-error',
      channel: 'commentary',
      text: refused,
      notice: 'error',
    });
    await emit({
      kind: 'outcome',
      outcome: 'interrupted',
      error: { code: 'INTERRUPTED', message: refused },
    });

    // No Turn waits for Check outcome: the Session is ready and a message continues the attempt
    // (D1's `capabilities.message`)...
    const settled = await snap(sessionId);
    expect(settled.activeTurn).toBeUndefined();
    expect(settled.session.readiness).toBe('ready');
    const provider = {
      providerId: 'mock',
      title: 'Mock',
      readiness: 'ready',
      models: [],
      modes: ['read-only', 'workspace-write'],
      capabilities: {
        questions: true,
        permissions: true,
        cancel: true,
        resume: true,
        modelOverride: false,
        effortOverride: false,
      },
    } satisfies ProviderDescriptor;
    const request = {
      authz: { resolveCapabilities: () => ({ view: true, manage: true, 'execute-write': true }) },
    } as unknown as FastifyRequest;
    const projected = effective(settled, request, () => provider, {
      projectId: 'project',
      sessionId,
    });
    expect(projected.session.capabilities.message).toBe(true);
    // ...and that Continue carries the answer the agent never received (D3).
    await expect(
      store!.call({ op: 'undelivered-answers', sessionId, turnId: start.turnId }),
    ).resolves.toEqual([
      {
        text: 'Which batches?',
        options: [{ id: 'a', label: 'All' }],
        answer: { optionIds: ['a'] },
      },
    ]);
  });
  it('checks single-selection answers before durable admission and expires native-cancelled questions', async () => {
    const { sessionId } = await create();
    const start = await store!.call<StartAdmission>({
      op: 'start',
      actor: 'user',
      sessionId,
      input: { requestId: randomUUID(), message: 'Question' },
    });
    await store!.call({
      op: 'fact',
      sessionId,
      ...start,
      driverSeq: 1,
      fact: { kind: 'work-open', key: 'q', workKind: 'interaction', title: 'Question' },
    });
    await store!.call({
      op: 'fact',
      sessionId,
      ...start,
      driverSeq: 2,
      fact: {
        kind: 'interaction',
        key: 'q',
        interaction: {
          kind: 'question',
          prompt: 'Pick',
          allowText: true,
          maxSelections: 1,
          options: [
            { id: 'a', label: 'A' },
            { id: 'b', label: 'B' },
          ],
        },
      },
    });
    const interactionId = (await snap(sessionId)).interaction!.interactionId;
    await expect(
      store!.call({
        op: 'respond',
        actor: 'user',
        sessionId,
        interactionId,
        input: { requestId: randomUUID(), kind: 'question', answer: { optionIds: ['a', 'b'] } },
      }),
    ).rejects.toMatchObject({ code: 'INTERACTION_RESPONSE_INVALID' });
    expect((await snap(sessionId)).interaction?.interactionId).toBe(interactionId);
    await store!.call({
      op: 'fact',
      sessionId,
      ...start,
      driverSeq: 3,
      fact: { kind: 'interaction-expired', key: 'q' },
    });
    expect((await snap(sessionId)).interaction).toBeUndefined();
    expect((await snap(sessionId)).activeTurn?.state).toBe('active');
    await expect(
      store!.call({
        op: 'respond',
        actor: 'user',
        sessionId,
        interactionId,
        input: { requestId: randomUUID(), kind: 'question', answer: { optionIds: ['a'] } },
      }),
    ).rejects.toMatchObject({ code: 'INTERACTION_EXPIRED' });
  });
  it('says what a running tool does, so a client names it in its own words', async () => {
    const { sessionId } = await create();
    const start = await store!.call<StartAdmission>({
      op: 'start',
      actor: 'user',
      sessionId,
      input: { requestId: randomUUID(), message: 'Inspect' },
    });
    let driverSeq = 0;
    const apply = async (fact: DriverFact) => {
      validateDriverFact(fact);
      await store!.call({ op: 'fact', sessionId, ...start, driverSeq: ++driverSeq, fact });
      const snapshot = await snap(sessionId);
      expect(sessionValidators.snapshot(snapshot)).toBe(true);

      return snapshot.currentActivity;
    };

    await apply({ kind: 'work-open', key: 'w', workKind: 'tool', title: 'Read' });
    const read = { kind: 'action-open', key: 'a', parentKey: 'w', title: 'Read' } as const;
    expect(await apply({ ...read, operation: 'read', subject: 'docs/a.md' })).toMatchObject({
      label: 'Read',
      operation: 'read',
      subject: 'docs/a.md',
    });
    // The newest running action names it, its own title included.
    expect(
      await apply({
        kind: 'action-open',
        key: 'b',
        parentKey: 'w',
        title: 'Bash',
        operation: 'command',
        subject: 'pnpm test',
      }),
    ).toMatchObject({ label: 'Bash', operation: 'command', subject: 'pnpm test' });
    // The newer one closes: the older one still running names it again.
    expect(await apply({ kind: 'action-update', key: 'b', state: 'completed' })).toMatchObject({
      label: 'Read',
      operation: 'read',
    });
    // None runs: only the Work, never an action that has closed.
    const idle = await apply({ kind: 'action-update', key: 'a', state: 'completed' });
    expect(idle).toMatchObject({ kind: 'tool', label: 'Read' });
    expect(idle).not.toHaveProperty('operation');
    expect(idle).not.toHaveProperty('subject');

    // A subject only the result names is kept; it never replaces the one an action opened with.
    await apply({ kind: 'work-open', key: 'late', workKind: 'tool', title: 'Late' });
    await apply({ ...read, key: 'c', parentKey: 'late' });
    await apply({ kind: 'action-update', key: 'c', state: 'completed', subject: 'Flow' });
    await apply({ ...read, key: 'd', parentKey: 'w', subject: 'docs/d.md' });
    await apply({ kind: 'action-update', key: 'd', state: 'completed', subject: 'Other' });
    const { items } = await store!.call<WorkPage>({
      op: 'work',
      sessionId,
      turnId: start.turnId,
      actor: 'user',
      limit: 40,
    });
    expect(items.map((item) => item.subject)).toEqual(['docs/a.md', 'Flow']);
  });
  it('bounds activity labels for valid long and multi-byte Work titles', async () => {
    const { sessionId } = await create();
    const start = await store!.call<StartAdmission>({
      op: 'start',
      actor: 'user',
      sessionId,
      input: { requestId: randomUUID(), message: 'Inspect' },
    });
    let driverSeq = 0;
    for (const title of ['x'.repeat(1500), '💬'.repeat(500)]) {
      const fact: DriverFact = {
        kind: 'work-open',
        key: String(driverSeq),
        workKind: 'tool',
        title,
      };
      validateDriverFact(fact);
      await store!.call({ op: 'fact', sessionId, ...start, driverSeq: ++driverSeq, fact });
      const snapshot = await snap(sessionId);
      expect(sessionValidators.snapshot(snapshot)).toBe(true);
      expect(Buffer.byteLength(snapshot.currentActivity!.label)).toBeLessThanOrEqual(1024);
      expect(snapshot.currentActivity!.label).not.toContain('\ufffd');
    }
  });
  it('pages escaped previews within the serialized JSON budget without losing older entries', async () => {
    const { sessionId } = await create();
    const start = await store!.call<StartAdmission>({
      op: 'start',
      actor: 'user',
      sessionId,
      input: { requestId: randomUUID(), message: 'Inspect' },
    });
    for (let driverSeq = 1; driverSeq <= 85; driverSeq++) {
      await store!.call({
        op: 'fact',
        sessionId,
        ...start,
        driverSeq,
        fact: {
          kind: 'text',
          key: String(driverSeq),
          channel: 'commentary',
          text: '\0'.repeat(2048),
        },
      });
    }

    const snapshot = await snap(sessionId);
    expect(Buffer.byteLength(JSON.stringify(snapshot))).toBeLessThanOrEqual(
      SessionLimits.pageBytes,
    );
    expect(snapshot.entries.length).toBeLessThan(40);
    expect(store!.readMetrics()).toMatchObject({ contentBytes: 0 });
    expect(store!.readMetrics().rows).toBeLessThanOrEqual(42);
    let history = snapshot.history;
    const entries = [...snapshot.entries];
    while (history.before) {
      const page = await store!.call<HistoryPage>({
        op: 'history',
        sessionId,
        actor: 'user',
        before: history.before,
        limit: 40,
      });
      expect(Buffer.byteLength(JSON.stringify(page))).toBeLessThanOrEqual(SessionLimits.pageBytes);
      expect(page.entries.length).toBeGreaterThan(0);
      entries.unshift(...page.entries);
      history = page.history;
    }

    expect(entries).toHaveLength(86);
    expect(new Set(entries.map((e) => e.id)).size).toBe(86);
    expect(entries.map((e) => e.ordinal)).toEqual(Array.from({ length: 86 }, (_, n) => n + 1));
  });
  it('budgets escaped Work/action pages including metadata and preserves cursor membership', async () => {
    const { sessionId } = await create();
    const start = await store!.call<StartAdmission>({
      op: 'start',
      actor: 'user',
      sessionId,
      input: { requestId: randomUUID(), message: '\0'.repeat(2048) },
    });
    let driverSeq = 0;
    const emit = (fact: DriverFact) =>
      store!.call({ op: 'fact', sessionId, ...start, driverSeq: ++driverSeq, fact });
    for (let n = 0; n < 45; n++) {
      await emit({ kind: 'work-open', key: 'w' + n, workKind: 'tool', title: '\0'.repeat(2048) });
    }

    let work = await store!.call<WorkPage>({
      op: 'work',
      sessionId,
      turnId: start.turnId,
      actor: 'user',
      limit: 40,
    });
    const workId = work.items.at(-1)!.workId;
    const workIds: string[] = [];
    for (;;) {
      expect(Buffer.byteLength(JSON.stringify(work))).toBeLessThanOrEqual(SessionLimits.pageBytes);
      workIds.push(...work.items.map((item) => item.workId));
      if (!work.history.before) {
        break;
      }

      work = await store!.call<WorkPage>({
        op: 'work',
        sessionId,
        turnId: start.turnId,
        actor: 'user',
        before: work.history.before,
        limit: 40,
      });
    }

    expect(new Set(workIds).size).toBe(45);
    expect(workIds).toHaveLength(45);
    for (let n = 0; n < 45; n++) {
      await emit({ kind: 'action-open', key: 'a' + n, parentKey: 'w44', title: '\0'.repeat(2048) });
    }

    let actions = await store!.call<ActionPage>({
      op: 'actions',
      sessionId,
      workId,
      actor: 'user',
      limit: 40,
    });
    const actionIds: string[] = [];
    for (;;) {
      expect(Buffer.byteLength(JSON.stringify(actions))).toBeLessThanOrEqual(
        SessionLimits.pageBytes,
      );
      actionIds.push(...actions.items.map((item) => item.actionId));
      if (!actions.history.before) {
        break;
      }

      actions = await store!.call<ActionPage>({
        op: 'actions',
        sessionId,
        workId,
        actor: 'user',
        before: actions.history.before,
        limit: 40,
      });
    }

    expect(new Set(actionIds).size).toBe(45);
    expect(actionIds).toHaveLength(45);
  });
  it('refuses an unrecognized database instead of treating its contents as a new store', async () => {
    directory = await mkdtemp(join(tmpdir(), 'nevo-session-foreign-'));
    const db = new DatabaseSync(join(directory, 'sessions.sqlite'));
    db.exec('CREATE TABLE unrelated(value TEXT)');
    db.close();
    await expect(openSessionStore({ directory, projectId: 'project' })).rejects.toMatchObject({
      code: 'SESSION_STORE_UNAVAILABLE',
    });
    const inspect = new DatabaseSync(join(directory, 'sessions.sqlite'));
    try {
      expect(inspect.prepare("SELECT name FROM sqlite_master WHERE type='table'").all()).toEqual([
        { name: 'unrelated' },
      ]);
    } finally {
      inspect.close();
    }
  });
  it('expires interaction immediately when live execution becomes unknown', async () => {
    const { sessionId } = await create();
    const start = await store!.call<StartAdmission>({
      op: 'start',
      actor: 'user',
      sessionId,
      input: { requestId: randomUUID(), message: 'Question' },
    });
    let driverSeq = 0;
    const emit = (fact: DriverFact) =>
      store!.call({ op: 'fact', sessionId, ...start, driverSeq: ++driverSeq, fact });
    await emit({ kind: 'work-open', key: 'q', workKind: 'interaction', title: 'Question' });
    await emit({
      kind: 'interaction',
      key: 'q',
      interaction: { kind: 'question', prompt: 'Continue?', allowText: true },
    });
    const interaction = (await snap(sessionId)).interaction!;
    await emit({ kind: 'lost', message: 'Connection outcome unknown' });
    expect((await snap(sessionId)).interaction).toBeUndefined();
    expect((await snap(sessionId)).activeTurn?.state).toBe('unknown');
    await expect(
      store!.call({
        op: 'respond',
        actor: 'user',
        sessionId,
        interactionId: interaction.interactionId,
        input: {
          kind: 'question',
          requestId: randomUUID(),
          answer: { text: 'yes', optionIds: [] },
        },
      }),
    ).rejects.toMatchObject({ code: 'INTERACTION_EXPIRED' });
    await expect(
      store!.call({
        op: 'cancel',
        actor: 'user',
        sessionId,
        turnId: start.turnId,
        requestId: randomUUID(),
      }),
    ).rejects.toMatchObject({ code: 'SESSION_RECOVERY_REQUIRED' });
  });
  it('admits only one concurrent Turn and returns the same durable request result', async () => {
    const { sessionId } = await create();
    const input = { requestId: randomUUID(), message: 'Same logical request' };
    const [first, retry] = await Promise.all([
      store!.call<StartAdmission>({ op: 'start', actor: 'user', sessionId, input }),
      store!.call<StartAdmission>({ op: 'start', actor: 'user', sessionId, input }),
    ]);
    expect(first.turnId).toBe(retry.turnId);
    expect([first.fresh, retry.fresh].filter(Boolean)).toHaveLength(1);
    await expect(
      store!.call({
        op: 'start',
        actor: 'user',
        sessionId,
        input: { ...input, requestId: randomUUID() },
      }),
    ).rejects.toMatchObject({ code: 'TURN_CONFLICT' });
  });
  it('preserves compound tool output and deduplicates usage across delta and total facts', async () => {
    const { sessionId } = await create();
    const start = await store!.call<StartAdmission>({
      op: 'start',
      actor: 'user',
      sessionId,
      input: { requestId: randomUUID(), message: 'Inspect' },
    });
    let driverSeq = 0;
    const emit = (fact: DriverFact) =>
      store!.call({ op: 'fact', sessionId, ...start, driverSeq: ++driverSeq, fact });
    await emit({ kind: 'work-open', key: 'tool', workKind: 'tool', title: 'Inspect' });
    await emit({ kind: 'action-open', parentKey: 'tool', key: 'one', title: 'Read one' });
    await emit({ kind: 'text', key: 'one', channel: 'tool-output', text: 'first' });
    const work = await store!.call<WorkPage>({
      op: 'work',
      sessionId,
      turnId: start.turnId,
      actor: 'user',
      limit: 40,
    });
    const workId = work.items[0]!.workId;
    const before = await store!.call<ActionPage>({
      op: 'actions',
      sessionId,
      workId,
      actor: 'user',
      limit: 40,
    });
    const oldRef = before.items[0]!.output!;
    await emit({ kind: 'text', key: 'one', channel: 'tool-output', text: ' second' });
    expect(
      await store!.call({ op: 'content', sessionId, ...oldRef, offset: 0, limitBytes: 65536 }),
    ).toMatchObject({ text: 'first', complete: true });
    await expect(
      store!.call({
        op: 'content',
        sessionId,
        ...oldRef,
        revision: '3',
        offset: 0,
        limitBytes: 65536,
      }),
    ).rejects.toMatchObject({ code: 'CONTENT_REVISION_UNAVAILABLE' });
    await emit({ kind: 'action-update', key: 'one', state: 'failed' });
    await emit({ kind: 'work-update', key: 'tool', state: 'completed' });
    await emit({ kind: 'usage', sampleId: 'delta', basis: 'delta', counters: { inputTokens: 4 } });
    await emit({ kind: 'usage', sampleId: 'delta', basis: 'delta', counters: { inputTokens: 4 } });
    await emit({
      kind: 'usage',
      sampleId: 'total',
      basis: 'turn-total',
      counters: { inputTokens: 7, outputTokens: 2 },
    });
    await emit({ kind: 'outcome', outcome: 'completed' });
    const settled = await store!.call<WorkPage>({
      op: 'work',
      sessionId,
      turnId: start.turnId,
      actor: 'user',
      limit: 40,
    });
    expect(settled.turn).toMatchObject({
      state: 'terminal',
      outcome: 'completed',
      usage: { inputTokens: 7, outputTokens: 2 },
    });
    const actions = await store!.call<ActionPage>({
      op: 'actions',
      sessionId,
      workId,
      actor: 'user',
      limit: 40,
    });
    expect(actions.items[0]).toMatchObject({ state: 'failed', output: { byteLength: 12 } });
    expect((await snap(sessionId)).entries.some((e) => e.text.text === 'first second')).toBe(false);
  });
  it('refuses another live owner and reopens after a clean release', async () => {
    const { sessionId } = await create();
    await expect(openSessionStore({ directory, projectId: 'project' })).rejects.toMatchObject({
      code: 'SESSION_STORE_BUSY',
    });
    await store!.close();
    store = await openSessionStore({ directory, projectId: 'project' });
    expect((await snap(sessionId)).session.sessionId).toBe(sessionId);
  });
  it('persists idempotency through terminalization and restart and rejects changed payload', async () => {
    const { sessionId } = await create(),
      input = { requestId: randomUUID(), message: 'Hello' };
    const start = await store!.call<StartAdmission>({
      op: 'start',
      actor: 'user',
      sessionId,
      input,
    });
    await expect(
      store!.call({
        op: 'start',
        actor: 'user',
        sessionId,
        input: { ...input, requestId: randomUUID() },
      }),
    ).rejects.toMatchObject({ code: 'TURN_CONFLICT' });
    await store!.call({
      op: 'fact',
      sessionId,
      ...start,
      driverSeq: 1,
      fact: { kind: 'outcome', outcome: 'completed' },
    });
    await store!.close();
    store = await openSessionStore({ directory, projectId: 'project' });
    expect(await store.call({ op: 'start', actor: 'user', sessionId, input })).toMatchObject({
      turnId: start.turnId,
      fresh: false,
    });
    await expect(
      store.call({
        op: 'start',
        actor: 'user',
        sessionId,
        input: { ...input, message: 'Changed' },
      }),
    ).rejects.toMatchObject({ code: 'IDEMPOTENCY_CONFLICT' });
  });
  it('reads UTF-8 ranges and opens large messages with a small preview', async () => {
    const { sessionId } = await create(),
      message = '😀'.repeat(20_000);
    await store!.call({
      op: 'start',
      actor: 'user',
      sessionId,
      input: { requestId: randomUUID(), message },
    });
    const snapshot = await snap(sessionId),
      ref = snapshot.entries[0]!.text.content!;
    expect(Buffer.byteLength(JSON.stringify(snapshot))).toBeLessThan(10_000);
    expect(snapshot.entries[0]!.text.complete).toBe(false);
    const page = await store!.call<ContentPage>({
      op: 'content',
      sessionId,
      ...ref,
      offset: 0,
      limitBytes: 65_535,
    });
    expect(page.nextOffset).toBe(65_532);
    expect(page.text).not.toContain('\ufffd');
    await expect(
      store!.call({ op: 'content', sessionId, ...ref, offset: 1, limitBytes: 4 }),
    ).rejects.toMatchObject({ code: 'SESSION_INPUT_INVALID' });
  });
  it('reads on from the preview of an answer whose character crosses byte 2048', async () => {
    const { sessionId } = await create();
    const start = await store!.call<StartAdmission>({
      op: 'start',
      actor: 'user',
      sessionId,
      input: { requestId: randomUUID(), message: 'Write' },
    });
    // "ł" is bytes 2047 and 2048, so the preview of the first part ends at 2047.
    const parts = ['a'.repeat(2047) + 'ł', 'b', ' and the rest'];
    for (const [index, text] of parts.entries()) {
      const fact: DriverFact = { kind: 'text', key: 'answer', channel: 'answer', text };
      await store!.call({ op: 'fact', sessionId, ...start, driverSeq: index + 1, fact });
    }

    const answer = (await snap(sessionId)).entries.find((entry) => entry.kind === 'answer')!.text;
    const rest = await store!.call<ContentPage>({
      op: 'content',
      sessionId,
      ...answer.content!,
      offset: Buffer.byteLength(answer.text),
      limitBytes: 65_535,
    });
    expect(answer.text + rest.text).toBe(parts.join(''));
  });
  it('pages older membership while new Turns arrive, binding cursors to the actor', async () => {
    const { sessionId } = await create();
    for (let n = 0; n < 25; n++) {
      const start = await store!.call<StartAdmission>({
        op: 'start',
        actor: 'user',
        sessionId,
        input: { requestId: randomUUID(), message: String(n) },
      });
      await store!.call({
        op: 'fact',
        sessionId,
        ...start,
        driverSeq: 1,
        fact: { kind: 'outcome', outcome: 'completed' },
      });
    }

    const snapshot = await snap(sessionId);
    expect(snapshot.entries).toHaveLength(40);
    const before = snapshot.history.before!;
    const page = await store!.call<HistoryPage>({
      op: 'history',
      sessionId,
      actor: 'user',
      before,
      limit: 40,
    });
    expect(page.entries).toHaveLength(10);
    expect(page.history.hasOlder).toBe(false);
    expect(new Set([...page.entries, ...snapshot.entries].map((e) => e.id)).size).toBe(50);
    await expect(
      store!.call({ op: 'history', sessionId, actor: 'other', before, limit: 40 }),
    ).rejects.toMatchObject({ code: 'SESSION_CURSOR_INVALID' });
  });
  it('expires orphaned mock execution at restart and ignores late terminal callbacks', async () => {
    const { sessionId } = await create();
    const start = await store!.call<StartAdmission>({
      op: 'start',
      actor: 'user',
      sessionId,
      input: { requestId: randomUUID(), message: 'Hello' },
    });
    await store!.close();
    store = await openSessionStore({ directory, projectId: 'project' });
    expect((await snap(sessionId)).activeTurn).toBeUndefined();
    expect((await snap(sessionId)).entries.at(-1)?.text.text).toBe('interrupted');
    // The restart settle has its own code: the Turn reads as stopped by the Runtime.
    expect(await store.call({ op: 'turn-ending', sessionId, turnId: start.turnId })).toMatchObject({
      session: true,
      ending: { outcome: 'interrupted', error: { code: 'RUNTIME_STOPPED' } },
    });
    expect(
      await store.call({
        op: 'fact',
        sessionId,
        ...start,
        driverSeq: 1,
        fact: { kind: 'outcome', outcome: 'completed' },
      }),
    ).toBe(false);
  });
  it('maintains Work counts and the Turn digest in the same write and settles them on restart', async () => {
    const { sessionId } = await create();
    const start = await store!.call<StartAdmission>({
      op: 'start',
      actor: 'user',
      sessionId,
      input: { requestId: randomUUID(), message: 'Inspect' },
    });
    let driverSeq = 0;
    const emit = (fact: DriverFact, admitted = start) => {
      validateDriverFact(fact);

      return store!.call({ op: 'fact', sessionId, ...admitted, driverSeq: ++driverSeq, fact });
    };

    const work = async (turnId = start.turnId) => {
      const page = await store!.call<WorkPage>({
        op: 'work',
        sessionId,
        turnId,
        actor: 'user',
        limit: 40,
      });
      expect(sessionValidators.work(page)).toBe(true);

      return page;
    };

    const summaries = async () =>
      (await snap(sessionId)).entries.filter((entry) => entry.kind === 'work-summary');
    await emit({ kind: 'work-open', key: 'c', workKind: 'commentary', title: 'Plan' });
    await emit({ kind: 'work-open', key: 't1', workKind: 'tool', title: 'Tools' });
    expect((await summaries())[0]!.digest).toBeUndefined();
    await emit({
      kind: 'action-open',
      key: 'a1',
      parentKey: 't1',
      title: 'Read',
      operation: 'read',
    });
    await emit({
      kind: 'action-open',
      key: 'a2',
      parentKey: 't1',
      title: 'Bash',
      operation: 'command',
    });
    await emit({ kind: 'action-update', key: 'a2', state: 'failed' });
    await emit({ kind: 'action-update', key: 'a1', state: 'completed' });
    await emit({ kind: 'work-update', key: 't1', state: 'completed' });
    await emit({ kind: 'work-open', key: 't2', workKind: 'tool', title: 'More tools' });
    const before = (await snap(sessionId)).eventSeq;
    await emit({ kind: 'action-open', key: 'a3', parentKey: 't2', title: 'Unknown' });
    const events = await store!.call<{
      events: { kind: string; changes: { entries?: unknown } }[];
    }>({ op: 'events', sessionId, after: before });
    const latestDigest = { opened: { read: 1, command: 1, other: 1 }, failed: { command: 1 } };
    expect(events.events.map((event) => event.kind)).toEqual(['work', 'conversation', 'turn']);
    expect(events.events[1]!.changes.entries).toEqual([
      expect.objectContaining({ kind: 'work-summary', revision: 2, digest: latestDigest }),
    ]);
    const [first, latest] = await summaries();
    expect(first!.digest).toEqual({ opened: { read: 1, command: 1 }, failed: { command: 1 } });
    expect(latest).toMatchObject({ revision: 2, digest: latestDigest });
    const live = await work();
    expect(live.counts).toEqual({
      total: 3,
      inProgress: 2,
      byKind: { commentary: 1, reasoning: 0, interaction: 0, tool: 2 },
    });
    const actions = await store!.call<ActionPage>({
      op: 'actions',
      sessionId,
      workId: live.items[2]!.workId,
      actor: 'user',
      limit: 40,
    });
    expect(actions.items.map((action) => action.operation)).toEqual(['other']);

    // Restart recovery interrupts the open mock Work and action; nothing is counted as failed.
    await store!.close();
    store = await openSessionStore({ directory, projectId: 'project' });
    expect((await work()).counts).toMatchObject({ total: 3, inProgress: 0 });
    expect((await summaries()).at(-1)!.digest).toEqual(latestDigest);

    // A failed Turn fails its open action, which the digest counts once.
    const next = await store.call<StartAdmission>({
      op: 'start',
      actor: 'user',
      sessionId,
      input: { requestId: randomUUID(), message: 'Edit' },
    });
    driverSeq = 0;
    await emit({ kind: 'work-open', key: 't', workKind: 'tool', title: 'Edit' }, next);
    await emit(
      { kind: 'action-open', key: 'a', parentKey: 't', title: 'Edit', operation: 'edit' },
      next,
    );
    await emit({ kind: 'outcome', outcome: 'failed' }, next);
    expect((await work(next.turnId)).counts).toEqual({
      total: 1,
      inProgress: 0,
      byKind: { commentary: 0, reasoning: 0, interaction: 0, tool: 1 },
    });
    expect((await summaries()).at(-1)).toMatchObject({
      turnId: next.turnId,
      digest: { opened: { edit: 1 }, failed: { edit: 1 } },
    });
  });
  it('counts interaction Work leaving active when answered and expired', async () => {
    const { sessionId } = await create();
    const start = await store!.call<StartAdmission>({
      op: 'start',
      actor: 'user',
      sessionId,
      input: { requestId: randomUUID(), message: 'Ask' },
    });
    let driverSeq = 0;
    const emit = (fact: DriverFact) =>
      store!.call({ op: 'fact', sessionId, ...start, driverSeq: ++driverSeq, fact });
    const counts = async () =>
      (
        await store!.call<WorkPage>({
          op: 'work',
          sessionId,
          turnId: start.turnId,
          actor: 'user',
          limit: 40,
        })
      ).counts;
    for (const key of ['q1', 'q2']) {
      await emit({ kind: 'work-open', key, workKind: 'interaction', title: 'Question' });
      await emit({
        kind: 'interaction',
        key,
        interaction: { kind: 'question', prompt: 'Continue?', allowText: true },
      });
    }

    expect(await counts()).toMatchObject({ inProgress: 2, byKind: { interaction: 2 } });
    await store!.call({
      op: 'respond',
      actor: 'user',
      sessionId,
      interactionId: (await snap(sessionId)).interaction!.interactionId,
      input: { kind: 'question', requestId: randomUUID(), answer: { text: 'yes', optionIds: [] } },
    });
    expect(await counts()).toMatchObject({ inProgress: 1 });
    await emit({ kind: 'interaction-expired', key: 'q2' });
    expect(await counts()).toMatchObject({ total: 2, inProgress: 0 });
  });
  it('omits Work counts and digest for a Turn recorded before the aggregate existed', async () => {
    const { sessionId } = await create('controlled');
    const start = await store!.call<StartAdmission>({
      op: 'start',
      actor: 'user',
      sessionId,
      input: { requestId: randomUUID(), message: 'Old' },
    });
    await store!.close();
    const db = new DatabaseSync(join(directory, 'sessions.sqlite'));
    try {
      db.prepare(
        "UPDATE turns SET data=json_remove(data,'$.work','$.workSummaryEntryId') WHERE id=?",
      ).run(start.turnId);
    } finally {
      db.close();
    }

    store = await openSessionStore({ directory, projectId: 'project' });
    let driverSeq = 0;
    const emit = (fact: DriverFact) =>
      store!.call({ op: 'fact', sessionId, ...start, driverSeq: ++driverSeq, fact });
    await emit({ kind: 'work-open', key: 't', workKind: 'tool', title: 'Tools' });
    await emit({ kind: 'action-open', key: 'a', parentKey: 't', title: 'Read', operation: 'read' });
    const page = await store.call<WorkPage>({
      op: 'work',
      sessionId,
      turnId: start.turnId,
      actor: 'user',
      limit: 40,
    });
    expect(page.items).toHaveLength(1);
    expect(page).not.toHaveProperty('counts');
    const entry = (await snap(sessionId)).entries.find((e) => e.kind === 'work-summary');
    expect(entry).toMatchObject({ revision: 1 });
    expect(entry).not.toHaveProperty('digest');
  });
});

describe('outcome reason', () => {
  it('keeps the reason a Turn ended with on its outcome entry', async () => {
    const { sessionId } = await create('claude');
    const start = await store!.call<StartAdmission>({
      op: 'start',
      actor: 'user',
      sessionId,
      nativeWorkspace: directory,
      nativeScope: 'account',
      input: { requestId: randomUUID(), message: 'First' },
    });
    const error = { code: 'TURN_CONFLICT', message: 'An unfinished project writer prevents it.' };
    await store!.call({
      op: 'fact',
      sessionId,
      turnId: start.turnId,
      invocationId: start.invocationId,
      driverSeq: 1,
      fact: { kind: 'outcome', outcome: 'failed', error },
    });
    const outcome = (await snap(sessionId)).entries.at(-1);
    expect(outcome).toMatchObject({ kind: 'outcome', text: { text: 'failed' }, error });
    expect(sessionValidators.snapshot(await snap(sessionId))).toBe(true);
  });
});

describe('native-stop evidence record', () => {
  it('records one well-formed process identity per invocation, only before the dispatch barrier', async () => {
    const { sessionId } = await create('claude');
    const start = await store!.call<StartAdmission>({
      op: 'start',
      actor: 'user',
      sessionId,
      nativeWorkspace: directory,
      nativeScope: 'account',
      input: { requestId: randomUUID(), message: 'First' },
    });
    const ids = { sessionId, turnId: start.turnId, invocationId: start.invocationId };
    const identity = { platform: 'posix' as const, groupId: 4242, leaderStart: '100' };
    await expect(
      store!.call({
        op: 'process-identity',
        ...ids,
        identity: { ...identity, groupId: -1 },
      }),
    ).rejects.toMatchObject({ code: 'SESSION_RECOVERY_REQUIRED' });
    await expect(store!.call({ op: 'process-identity', ...ids, identity })).resolves.toBe(true);
    await expect(
      store!.call({ op: 'process-identity', ...ids, identity: { ...identity, groupId: 4243 } }),
    ).rejects.toMatchObject({ code: 'SESSION_RECOVERY_REQUIRED' });
    await store!.call({ op: 'dispatch-intent', ...ids });
    await expect(
      store!.call<unknown[]>({ op: 'effect-candidates', sessionId, turnId: start.turnId }),
    ).resolves.toEqual([
      expect.objectContaining({ turnId: start.turnId, nativeProcess: identity }),
    ]);
  });

  it('refuses evidence recorded after the dispatch barrier', async () => {
    const { sessionId } = await create('claude');
    const start = await store!.call<StartAdmission>({
      op: 'start',
      actor: 'user',
      sessionId,
      nativeWorkspace: directory,
      nativeScope: 'account',
      input: { requestId: randomUUID(), message: 'First' },
    });
    const ids = { sessionId, turnId: start.turnId, invocationId: start.invocationId };
    await store!.call({ op: 'dispatch-intent', ...ids });
    await expect(
      store!.call({
        op: 'process-identity',
        ...ids,
        identity: { platform: 'posix', groupId: 4242 },
      }),
    ).rejects.toMatchObject({ code: 'SESSION_RECOVERY_REQUIRED' });
    await expect(
      store!.call<unknown[]>({ op: 'effect-candidates', sessionId, turnId: start.turnId }),
    ).resolves.toEqual([]);
  });
});

describe("SpecFlow's own request", () => {
  it('keeps the brief as the request text and marks it with its origin', async () => {
    const { sessionId } = await create();
    const origin = {
      kind: 'specflow-step-brief' as const,
      specId: 'spec-1',
      step: { id: 'breakdown', title: 'Break the solution down' },
      attempt: 2,
      handoff: {
        kind: 'transition' as const,
        from: { step: 'breakdown-review', attempt: 1 },
        transition: 'changes-requested',
        result: 'fail',
        feedback: 'Split the API Task.',
        artifacts: [],
      },
    };
    await store!.call<StartAdmission>({
      op: 'start',
      actor: 'user',
      sessionId,
      input: { requestId: randomUUID(), message: '# Brief: Break the solution down' },
      origin,
    });

    const snapshot = await snap(sessionId);
    const request = snapshot.entries.find((entry) => entry.kind === 'request');
    expect(request).toMatchObject({ text: { text: '# Brief: Break the solution down' }, origin });
    expect(sessionValidators.snapshot(snapshot)).toBe(true);
  });

  it('truncates oversized stored handoff feedback on read so the snapshot still satisfies schema validation', async () => {
    const { sessionId } = await create();
    const origin = {
      kind: 'specflow-step-brief' as const,
      specId: 'spec-1',
      step: { id: 'review', title: 'Review' },
      attempt: 1,
      handoff: {
        kind: 'transition' as const,
        from: { step: 'implement', attempt: 1 },
        transition: 'implemented',
        result: 'done',
        feedback: 'x'.repeat(20000),
        artifacts: [],
      },
    };
    await store!.call<StartAdmission>({
      op: 'start',
      actor: 'user',
      sessionId,
      input: { requestId: randomUUID(), message: '# Brief: Review' },
      origin,
    });

    const snapshot = await snap(sessionId);
    const request = snapshot.entries.find((entry) => entry.kind === 'request');
    expect(
      request?.origin?.kind === 'specflow-step-brief' && request.origin.handoff?.feedback?.length,
    ).toBe(16384);
    expect(sessionValidators.snapshot(snapshot)).toBe(true);
  });
});

/**
 * The brief delivery registry (incremental brief): a section counts as delivered only once the
 * provider's model answered the Turn in the native conversation the next Turn resumes; it keeps the
 * last delivered version, and a compaction or a new native conversation forgets it.
 */
describe('brief delivery registry', () => {
  const A = 'a'.repeat(64);
  const B = 'b'.repeat(64);
  const nativeOf = (workspace: string) => ({
    nativeWorkspace: workspace,
    nativeScope: 'account',
  });
  const deliveries = (sessionId: string) =>
    store!.call<{
      basis: string;
      sections: { section: string; sha256: string }[];
      lastTurnId?: string;
    }>({
      op: 'brief-deliveries',
      sessionId,
    });

  /** Starts a Turn delivering `sections`; `answered`: the model answers it, then it completes. */
  async function turn(
    sessionId: string,
    workspace: string,
    sections: { section: string; sha256: string | null }[],
    answered: boolean,
    providerSessionId?: string,
  ) {
    const { basis } = await deliveries(sessionId);
    const admitted = await store!.call<StartAdmission>({
      op: 'start',
      actor: 'user',
      sessionId,
      ...nativeOf(workspace),
      input: { requestId: randomUUID(), message: 'Brief' },
      briefDelivery: { basis, sections },
    });
    const fact = (driverSeq: number, f: DriverFact) =>
      store!.call({ op: 'fact', sessionId, ...admitted, driverSeq, fact: f });
    await store!.call({ op: 'dispatch-intent', sessionId, ...admitted });
    await fact(1, {
      kind: 'correlation',
      providerSessionId: providerSessionId ?? admitted.providerContext!.nativeSessionId,
    });
    // Correlation alone is no proof the model received the request.
    const afterCorrelation = await deliveries(sessionId);
    if (answered) {
      await fact(2, { kind: 'text', key: 'answer', channel: 'answer', text: 'On it.' });
      await fact(3, { kind: 'outcome', outcome: 'completed' });
    } else {
      await fact(2, { kind: 'outcome', outcome: 'interrupted' });
    }

    return { admitted, afterCorrelation };
  }

  it('records the sections only once the model answered, and keeps the last delivered version', async () => {
    const { sessionId } = await create('claude');
    const workspace = join(directory, 'workspace');
    const first = await turn(sessionId, workspace, [{ section: 'rules', sha256: A }], true);
    expect(first.afterCorrelation.sections).toEqual([]);
    expect((await deliveries(sessionId)).sections).toEqual([{ section: 'rules', sha256: A }]);

    await turn(sessionId, workspace, [{ section: 'rules', sha256: B }], true);
    expect((await deliveries(sessionId)).sections).toEqual([{ section: 'rules', sha256: B }]);

    // A withdrawn section is forgotten, so it is sent whole when it returns.
    await turn(sessionId, workspace, [{ section: 'rules', sha256: null }], true);
    expect((await deliveries(sessionId)).sections).toEqual([]);
  });

  it('names the Turn whose brief the conversation answered last, and none once that is uncertain', async () => {
    const { sessionId } = await create('claude');
    const workspace = join(directory, 'workspace');
    expect(await deliveries(sessionId)).not.toHaveProperty('lastTurnId');

    const sections = (sha256: string) => [
      { section: 'rules', sha256: A },
      { section: 'header', sha256 },
    ];
    await turn(sessionId, workspace, sections(A), true);
    const second = await turn(sessionId, workspace, sections(B), true);
    expect((await deliveries(sessionId)).lastTurnId).toBe(second.admitted.turnId);

    // The next brief may be in the conversation or not: which one it holds last is unknown.
    await turn(sessionId, workspace, sections(A), false);
    expect(await deliveries(sessionId)).not.toHaveProperty('lastTurnId');
  });

  it('marks what a dispatched Turn sent differently uncertain when the model never answered it (A, B stopped)', async () => {
    const { sessionId } = await create('claude');
    const workspace = join(directory, 'workspace');
    const C = 'c'.repeat(64);
    await turn(
      sessionId,
      workspace,
      [
        { section: 'rules', sha256: A },
        { section: 'role', sha256: C },
        { section: 'documents', sha256: C },
      ],
      true,
    );
    // Sent B, withdrew `documents` and added `tasks`, then stopped before the model answered: the
    // request may or may not be in the native transcript, so each of them is uncertain; `role` was
    // sent unchanged and stays.
    await turn(
      sessionId,
      workspace,
      [
        { section: 'rules', sha256: B },
        { section: 'role', sha256: C },
        { section: 'tasks', sha256: B },
        { section: 'documents', sha256: null },
      ],
      false,
    );

    expect((await deliveries(sessionId)).sections).toEqual([
      { section: 'documents', sha256: UNCERTAIN_DELIVERY },
      { section: 'role', sha256: C },
      { section: 'rules', sha256: UNCERTAIN_DELIVERY },
      { section: 'tasks', sha256: UNCERTAIN_DELIVERY },
    ]);
  });

  it('marks a withdrawal uncertain when the dispatch failed before the model answered (A, withdrawn stopped, A)', async () => {
    const { sessionId } = await create('claude');
    const workspace = join(directory, 'workspace');
    await turn(
      sessionId,
      workspace,
      [
        { section: 'rules', sha256: A },
        { section: 'documents', sha256: B },
      ],
      true,
    );
    // The withdrawal of `documents` was dispatched but the model never answered (a stop, or a
    // provider sign-in failure): the conversation may hold the withdrawal or not.
    await turn(
      sessionId,
      workspace,
      [
        { section: 'rules', sha256: A },
        { section: 'documents', sha256: null },
      ],
      false,
    );
    expect((await deliveries(sessionId)).sections).toEqual([
      { section: 'documents', sha256: UNCERTAIN_DELIVERY },
      { section: 'rules', sha256: A },
    ]);

    // `documents` applies again as B: it is sent (the registry no longer counts B delivered), and
    // the confirmed delivery replaces the uncertain value.
    await turn(
      sessionId,
      workspace,
      [
        { section: 'rules', sha256: A },
        { section: 'documents', sha256: B },
      ],
      true,
    );
    expect((await deliveries(sessionId)).sections).toEqual([
      { section: 'documents', sha256: B },
      { section: 'rules', sha256: A },
    ]);
  });

  it('keeps the registry when a Turn ends before its dispatch', async () => {
    const { sessionId } = await create('claude');
    const workspace = join(directory, 'workspace');
    await turn(sessionId, workspace, [{ section: 'rules', sha256: A }], true);
    const { basis } = await deliveries(sessionId);
    const admitted = await store!.call<StartAdmission>({
      op: 'start',
      actor: 'user',
      sessionId,
      ...nativeOf(workspace),
      input: { requestId: randomUUID(), message: 'Brief' },
      briefDelivery: { basis, sections: [{ section: 'rules', sha256: B }] },
    });
    await store!.call({
      op: 'fact',
      sessionId,
      ...admitted,
      driverSeq: 1,
      fact: { kind: 'outcome', outcome: 'failed' },
    });

    expect((await deliveries(sessionId)).sections).toEqual([{ section: 'rules', sha256: A }]);
  });

  it('drops the pending delivery of a Turn compacted before the model answered', async () => {
    const { sessionId } = await create('claude');
    const workspace = join(directory, 'workspace');
    await turn(sessionId, workspace, [{ section: 'rules', sha256: A }], true);
    const { basis } = await deliveries(sessionId);
    const next = await store!.call<StartAdmission>({
      op: 'start',
      actor: 'user',
      sessionId,
      ...nativeOf(workspace),
      input: { requestId: randomUUID(), message: 'Brief' },
      briefDelivery: { basis, sections: [{ section: 'rules', sha256: B }] },
    });
    const fact = (driverSeq: number, f: DriverFact) =>
      store!.call({ op: 'fact', sessionId, ...next, driverSeq, fact: f });
    await store!.call({ op: 'dispatch-intent', sessionId, ...next });
    await fact(1, {
      kind: 'correlation',
      providerSessionId: next.providerContext!.nativeSessionId,
    });
    await fact(2, { kind: 'context-compacted' });
    await fact(3, { kind: 'text', key: 'answer', channel: 'answer', text: 'On it.' });
    await fact(4, { kind: 'outcome', outcome: 'completed' });

    expect((await deliveries(sessionId)).sections).toEqual([]);
  });

  it('records nothing before a Runtime restart settles an undispatched Turn', async () => {
    const { sessionId } = await create('claude');
    const workspace = join(directory, 'workspace');
    const { basis } = await deliveries(sessionId);
    await store!.call<StartAdmission>({
      op: 'start',
      actor: 'user',
      sessionId,
      ...nativeOf(workspace),
      input: { requestId: randomUUID(), message: 'Brief' },
      briefDelivery: { basis, sections: [{ section: 'rules', sha256: A }] },
    });
    await store!.close();
    store = await openSessionStore({ directory, projectId: 'project' });

    expect((await deliveries(sessionId)).sections).toEqual([]);
  });

  it('forgets everything when the provider reports the context compacted', async () => {
    const { sessionId } = await create('claude');
    const workspace = join(directory, 'workspace');
    const { admitted } = await turn(sessionId, workspace, [], false);
    expect(admitted.providerContext?.resume).toBe(false);
    await turn(sessionId, workspace, [{ section: 'rules', sha256: A }], true);
    expect((await deliveries(sessionId)).sections).toHaveLength(1);

    const { basis } = await deliveries(sessionId);
    const next = await store!.call<StartAdmission>({
      op: 'start',
      actor: 'user',
      sessionId,
      ...nativeOf(workspace),
      input: { requestId: randomUUID(), message: 'Brief' },
      briefDelivery: { basis, sections: [] },
    });
    const fact = (driverSeq: number, f: DriverFact) =>
      store!.call({ op: 'fact', sessionId, ...next, driverSeq, fact: f });
    await store!.call({ op: 'dispatch-intent', sessionId, ...next });
    await fact(1, {
      kind: 'correlation',
      providerSessionId: next.providerContext!.nativeSessionId,
    });
    await fact(2, { kind: 'context-compacted' });
    await fact(3, { kind: 'outcome', outcome: 'completed' });

    expect((await deliveries(sessionId)).sections).toEqual([]);
  });

  it('counts nothing as delivered when the next Turn starts a new native conversation', async () => {
    const { sessionId } = await create('claude');
    const workspace = join(directory, 'workspace');
    const { basis } = await deliveries(sessionId);
    const start = await store!.call<StartAdmission>({
      op: 'start',
      actor: 'user',
      sessionId,
      ...nativeOf(workspace),
      input: { requestId: randomUUID(), message: 'Brief' },
      briefDelivery: { basis, sections: [{ section: 'rules', sha256: A }] },
    });
    await store!.call({ op: 'dispatch-intent', sessionId, ...start });
    // The provider never confirmed its native context: nothing is resumed, nothing is recorded.
    await store!.call({
      op: 'fact',
      sessionId,
      ...start,
      driverSeq: 1,
      fact: { kind: 'text', key: 'answer', channel: 'answer', text: 'Hello' },
    });
    await store!.call({
      op: 'fact',
      sessionId,
      ...start,
      driverSeq: 2,
      fact: { kind: 'outcome', outcome: 'failed' },
    });

    expect((await deliveries(sessionId)).sections).toEqual([]);
  });

  it('refuses a Turn composed against another registry state', async () => {
    const { sessionId } = await create('claude');
    const workspace = join(directory, 'workspace');
    const stale = (await deliveries(sessionId)).basis;
    await turn(sessionId, workspace, [{ section: 'rules', sha256: A }], true);

    await expect(
      store!.call({
        op: 'start',
        actor: 'user',
        sessionId,
        ...nativeOf(workspace),
        input: { requestId: randomUUID(), message: 'Brief' },
        briefDelivery: { basis: stale, sections: [] },
      }),
    ).rejects.toMatchObject({ code: 'TURN_CONFLICT' });
  });
});
