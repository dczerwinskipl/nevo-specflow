// `workflow.previous` (ADR 0036): the broker's bounded read of the conversation an attempt continues.
import { describe, expect, it, vi } from 'vitest';

import type { ConversationEntry } from '@nevo/specflow-contracts/sessions';
import { deriveAgentScope, type AgentPreviousChain } from '@nevo/specflow-engine';

import { SessionError } from '../../sessions/errors';
import type { StoreCommand } from '../../sessions/persistence/protocol';
import { createCapabilityRegistry, type CapabilityBinding } from '../capability/registry';
import { createBrokerDispatcher, type BrokerDocuments } from './dispatch';
import { createBrokerPrevious } from './previous';

const CONTENT = { contentId: 'c1', revision: 'r', byteLength: 9000 };

let ordinal = 0;
function entry(
  turnId: string,
  kind: ConversationEntry['kind'],
  text: string,
  extra: Partial<ConversationEntry> = {},
): ConversationEntry {
  ordinal += 1;

  return {
    id: `00000000-0000-4000-8000-${String(ordinal).padStart(12, '0')}`,
    ordinal,
    revision: 1,
    turnId,
    kind,
    text: { text, complete: true },
    createdAt: `2026-12-15T10:00:${String(ordinal).padStart(2, '0')}Z`,
    ...extra,
  };
}

const chainOf = (...ids: readonly string[]): AgentPreviousChain => ({
  admitted: true,
  total: ids.length,
  attempts: ids.map((id, index) => ({
    agentAttemptId: id,
    step: 'implement',
    attempt: ids.length - index,
    provider: 'codex',
    model: 'gpt',
    sessionId: `session-${id}`,
    turnIds: [`turn-${id}`],
  })),
});

/**
 * A Session store holding `entries` (oldest first) per Session, paged like the real one: the
 * snapshot is the newest page, `history` the page before a cursor (`<session>@<upper>`).
 */
function storeOf(sessions: Record<string, readonly ConversationEntry[]>, pageSize = 40) {
  const calls: StoreCommand[] = [];
  const page = (sessionId: string, upper: number) => {
    const all = (sessions[sessionId] ?? []).filter((item) => item.ordinal < upper);
    const entries = all.slice(-pageSize);
    const hasOlder = all.length > entries.length;

    return {
      entries,
      history: {
        hasOlder,
        ...(hasOlder ? { before: `${sessionId}@${String(entries[0]!.ordinal)}` } : {}),
      },
    };
  };

  return {
    calls,
    store: {
      call<T>(command: StoreCommand): Promise<T> {
        calls.push(command);
        if (command.op === 'snapshot') {
          if (!sessions[command.sessionId]) {
            return Promise.reject(new SessionError('SESSION_NOT_FOUND', 'Session not found.'));
          }

          return Promise.resolve({
            snapshot: page(command.sessionId, Number.MAX_SAFE_INTEGER),
          } as T);
        }

        if (command.op === 'history') {
          const [sessionId, upper] = command.before.split('@');
          if (sessionId !== command.sessionId) {
            return Promise.reject(
              new SessionError('SESSION_CURSOR_INVALID', 'Invalid history cursor.'),
            );
          }

          return Promise.resolve(page(command.sessionId, Number(upper)) as T);
        }

        return Promise.reject(new Error(`unexpected ${command.op}`));
      },
    },
  };
}

const binding = (invocationId = 'inv-b'): CapabilityBinding => ({
  invocationId,
  sessionId: 'session-b',
  turnId: 'turn-b',
  specId: 'S1',
  workspace: '/work/one',
  scope: deriveAgentScope({
    kind: 'attempt',
    specId: 'S1',
    attemptId: 'B',
    step: 'implement',
    attempt: 3,
    producesTasks: false,
    taskScopeEditable: false,
    readsPredecessor: true,
  }),
  actor: { class: 'agent', details: { provider: 'claude', sessionId: 'session-b' } },
});

function reader(
  sessions: Record<string, readonly ConversationEntry[]>,
  chain: AgentPreviousChain = chainOf('A2', 'A1'),
  pageSize?: number,
) {
  const { store, calls } = storeOf(sessions, pageSize);
  const chainCalls = vi.fn((attemptId: string) => {
    void attemptId;

    return Promise.resolve(chain);
  });

  return {
    previous: createBrokerPrevious({ chain: chainCalls, store: () => store }),
    calls,
    chainCalls,
  };
}

describe('workflow.previous', () => {
  it("reads the immediate predecessor's own Turns only, newest first", async () => {
    const sessions = {
      'session-A2': [
        entry('turn-A2', 'request', 'the brief text, long and full of instructions', {
          origin: {
            kind: 'specflow-step-brief',
            specId: 'S1',
            step: { id: 'implement', title: 'Implement' },
            attempt: 2,
          },
        }),
        entry('turn-A2', 'commentary', 'I start with the parser.'),
        entry('turn-other', 'request', 'an ad-hoc question of the owner'),
        entry('turn-other', 'answer', 'an ad-hoc answer'),
        entry('turn-A2', 'answer', 'Half done.'),
      ],
    };
    const { previous, chainCalls } = reader(sessions);

    const read = await previous.read(binding(), {});

    // The chain is derived from the binding's attempt, never from the request.
    expect(chainCalls).toHaveBeenCalledWith('B');
    expect(read.ok).toBe(true);
    const page = read.ok ? read.page : undefined;
    expect(page?.attempt.agentAttemptId).toBe('A2');
    expect(page?.entries.map((item) => [item.kind, item.text])).toEqual([
      ['answer', 'Half done.'],
      ['commentary', 'I start with the parser.'],
      ['brief', `SpecFlow's brief starting step "Implement" (implement), attempt 2.`],
    ]);
    expect(page).toMatchObject({ page: 1, pagesLeft: 9, chainTotal: 2 });
    expect(page?.before).toBeUndefined();
  });

  it('shows tool work by operation name and state only, and copies no content reference or Work id', async () => {
    const sessions = {
      'session-A2': [
        entry('turn-A2', 'work-summary', 'Run `curl https://secret.example/?token=x`', {
          workId: '00000000-0000-4000-8000-00000000abcd',
          digest: { opened: { command: 2, read: 1 }, failed: { command: 1 } },
          text: { text: 'Run `curl ...`', complete: false, content: CONTENT },
        }),
        entry('turn-A2', 'commentary', 'x'.repeat(10), {
          text: { text: 'partial', complete: false, content: CONTENT },
        }),
      ],
    };
    const { previous } = reader(sessions);

    const read = await previous.read(binding(), {});
    const page = read.ok ? read.page : undefined;

    expect(page?.entries[1]).toEqual({
      turnId: 'turn-A2',
      at: expect.any(String) as string,
      kind: 'tool-work',
      tools: { opened: { command: 2, read: 1 }, failed: { command: 1 } },
    });
    expect(page?.entries[0]).toMatchObject({ kind: 'commentary', text: 'partial', cut: true });
    const json = JSON.stringify(page);
    expect(json).not.toMatch(/curl|contentId|workId|abcd/);
  });

  it('says that a Turn failed, not that a limit stopped it, which only some may see', async () => {
    const sessions = {
      'session-A2': [
        entry('turn-A2', 'commentary', 'Limit.', {
          notice: { severity: 'error' },
          error: { code: 'PROVIDER_FAILED', message: 'Limit.', reason: 'provider-limit' },
        }),
        entry('turn-A2', 'outcome', 'failed', {
          error: { code: 'PROVIDER_FAILED', message: 'Limit.', reason: 'provider-limit' },
        }),
        entry('turn-A2', 'outcome', 'failed', {
          error: {
            code: 'SESSION_RECOVERY_REQUIRED',
            message: 'Gone.',
            reason: 'native-resume-refused',
          },
        }),
      ],
    };

    const read = await reader(sessions).previous.read(binding(), {});

    expect(read.ok ? read.page.entries.map((item) => item.error) : undefined).toEqual([
      { code: 'SESSION_RECOVERY_REQUIRED', reason: 'native-resume-refused' },
      { code: 'PROVIDER_FAILED' },
      undefined,
    ]);
    expect(JSON.stringify(read)).not.toMatch(/limit\./i);
  });

  it('selects another attempt of the chain and refuses any id outside it', async () => {
    const sessions = {
      'session-A1': [entry('turn-A1', 'answer', 'from A1')],
      'session-A2': [entry('turn-A2', 'answer', 'from A2')],
      'session-X': [entry('turn-X', 'answer', 'not in the chain')],
    };
    const { previous, calls } = reader(sessions);

    const older = await previous.read(binding(), { agentAttemptId: 'A1' });
    expect(older.ok && older.page.entries.map((item) => item.text)).toEqual(['from A1']);

    calls.length = 0;
    const outside = await previous.read(binding(), { agentAttemptId: 'X' });
    expect(outside).toMatchObject({
      ok: false,
      code: 'AGENT_SCOPE_REFUSED',
      details: { reason: 'not-in-chain' },
    });
    expect(calls).toEqual([]);
  });

  it("passes on the Engine's refusal of an independent step or an attempt that continues nothing", async () => {
    const { previous, calls } = reader(
      {},
      { admitted: false, reason: 'independent', message: 'judges independently' },
    );

    expect(await previous.read(binding(), {})).toEqual({
      ok: false,
      code: 'AGENT_SCOPE_REFUSED',
      message: 'judges independently',
      details: { reason: 'independent', operation: 'workflow.previous' },
    });
    expect(calls).toEqual([]);
  });

  it('pages back with the cursor, looking past other Turns, and refuses a cursor of another Session', async () => {
    const sessions = {
      'session-A2': [
        entry('turn-A2', 'answer', 'oldest'),
        ...Array.from({ length: 6 }, (_, index) =>
          entry('turn-other', 'answer', `other ${String(index)}`),
        ),
        entry('turn-A2', 'answer', 'newest'),
      ],
    };
    const { previous } = reader(sessions, chainOf('A2', 'A1'), 2);

    const first = await previous.read(binding(), {});
    expect(first.ok && first.page.entries.map((item) => item.text)).toEqual(['newest']);
    const before = first.ok ? first.page.before : undefined;
    expect(before).toBeDefined();

    // Two store pages hold only other Turns; the read looks through them to the attempt's own.
    const second = await previous.read(binding(), { before: before! });
    expect(second.ok && second.page.entries.map((item) => item.text)).toEqual(['oldest']);
    expect(second.ok && second.page.before).toBeUndefined();

    const foreign = await previous.read(binding(), { agentAttemptId: 'A1', before: before! });
    expect(foreign).toMatchObject({ ok: false, code: 'SESSION_CURSOR_INVALID' });
  });

  it('serves at most ten pages of an attempt per Turn, then points to the Session view', async () => {
    const sessions = { 'session-A2': [entry('turn-A2', 'answer', 'a')] };
    const { previous } = reader(sessions);
    for (let index = 0; index < 10; index += 1) {
      expect((await previous.read(binding(), {})).ok).toBe(true);
    }

    const refused = await previous.read(binding(), {});
    expect(refused).toMatchObject({ ok: false, details: { reason: 'page-limit' } });
    expect(!refused.ok && refused.message).toMatch(/Session view/);
    // Another Turn counts its own pages.
    expect((await previous.read(binding('inv-next'), {})).ok).toBe(true);
  });

  it('counts no page that held none of the attempt’s entries, and still looks through a bounded number of store pages', async () => {
    const sessions = {
      'session-A2': [
        entry('turn-A2', 'answer', 'own'),
        ...Array.from({ length: 10 }, (_, index) =>
          entry('turn-other', 'answer', `other ${String(index)}`),
        ),
      ],
    };
    const { previous, calls } = reader(sessions, chainOf('A2', 'A1'), 2);

    const empty = await previous.read(binding(), {});
    expect(empty.ok && empty.page).toMatchObject({ entries: [], page: 0, pagesLeft: 10 });
    expect(calls).toHaveLength(4);

    const before = empty.ok ? empty.page.before : undefined;
    expect(before).toBeDefined();
    const own = await previous.read(binding(), { before: before! });
    expect(own.ok && own.page).toMatchObject({ page: 1, pagesLeft: 9 });
    expect(own.ok && own.page.entries.map((item) => item.text)).toEqual(['own']);
  });

  it('keeps a page within 40 entries and 32 KiB', async () => {
    const sessions = {
      'session-A2': Array.from({ length: 40 }, () => entry('turn-A2', 'answer', 'ż'.repeat(2000))),
    };
    const { previous } = reader(sessions);

    const read = await previous.read(binding(), {});
    const page = read.ok ? read.page : undefined;

    expect(page?.entries).toHaveLength(40);
    expect(Buffer.byteLength(JSON.stringify(page?.entries), 'utf8')).toBeLessThanOrEqual(32 * 1024);
    expect(page?.entries.every((item) => item.cut === true)).toBe(true);
  });

  it('refuses through the dispatcher outside an attempt, and for an attempt not granted the read', async () => {
    const registry = createCapabilityRegistry();
    const documents = {
      workspaceOf: () => Promise.resolve('/work/one'),
    } as unknown as BrokerDocuments;
    const { previous, chainCalls } = reader({});
    const dispatcher = createBrokerDispatcher({ registry, documents, previous });
    const mint = (bound: CapabilityBinding) => {
      const handle = registry.mint(bound);
      handle.activate();

      return handle.value;
    };

    const request = (capability: string) =>
      JSON.stringify({
        protocol: 1,
        capability,
        requestId: 'request-0001',
        operation: { name: 'workflow.previous', specId: 'S1' },
      });

    const adHoc = await dispatcher.handle(
      request(
        mint({
          ...binding('inv-ad-hoc'),
          scope: deriveAgentScope({ kind: 'ad-hoc', specId: 'S1' }),
        }),
      ),
    );
    expect(adHoc).toMatchObject({ ok: false, error: { code: 'AGENT_SCOPE_REFUSED' } });
    expect(!adHoc.ok && adHoc.error.message).toMatch(/Session view/);

    const independent = await dispatcher.handle(
      request(
        mint({
          ...binding('inv-reviewer'),
          scope: deriveAgentScope({
            kind: 'attempt',
            specId: 'S1',
            attemptId: 'R',
            step: 'review',
            attempt: 2,
            producesTasks: false,
            taskScopeEditable: false,
          }),
        }),
      ),
    );
    expect(independent).toMatchObject({ ok: false, error: { code: 'AGENT_SCOPE_REFUSED' } });
    expect(!independent.ok && independent.error.message).toMatch(/judges independently/);
    expect(chainCalls).not.toHaveBeenCalled();

    // A request naming the attempt it reads as "attempt" is refused: only the broker decides that.
    const named = await dispatcher.handle(
      JSON.stringify({
        protocol: 1,
        capability: mint(binding('inv-named')),
        requestId: 'request-0002',
        operation: { name: 'workflow.previous', specId: 'S1', attempt: 1 },
      }),
    );
    expect(named).toMatchObject({ ok: false, error: { code: 'AGENT_REQUEST_REFUSED' } });
  });
});
