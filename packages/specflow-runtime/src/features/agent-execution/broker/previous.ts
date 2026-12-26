import {
  AGENT_PREVIOUS_LIMITS,
  type AgentPreviousEntry,
  type AgentPreviousPage,
} from '@nevo/specflow-contracts/runtime';
import type { ConversationEntry } from '@nevo/specflow-contracts/sessions';
import type { AgentPreviousChain, PreviousAgentAttempt } from '@nevo/specflow-engine';

import { SessionError } from '../../sessions/errors';
import { withoutLimitErrors } from '../../sessions/limit-privacy';
import type { StoreCommand } from '../../sessions/persistence/protocol';
import type { CapabilityBinding } from '../capability/registry';

/** A Session store page as the reads below use it (`snapshot`'s and `history`'s). */
interface ConversationPage {
  readonly entries: readonly ConversationEntry[];
  readonly history: { readonly hasOlder: boolean; readonly before?: string };
}

/** The Session store reads `workflow.previous` makes: the same store calls the Session routes make. */
export interface PreviousSessionStore {
  call<T>(this: void, command: StoreCommand): Promise<T>;
}

export type PreviousReadResult =
  | { readonly ok: true; readonly page: AgentPreviousPage }
  | {
      readonly ok: false;
      readonly code: string;
      readonly message: string;
      readonly details?: Record<string, unknown>;
    };

/**
 * Store pages one read looks through for the attempt's own entries (a Session may hold other
 * attempts' or ad-hoc Turns after them); a read that finds none returns the cursor to go on.
 */
const STORE_PAGES_PER_READ = 4;
/** Characters of one entry's text before the page's byte budget cuts it further. */
const ENTRY_TEXT_MAX = 1200;
const ENTRY_TEXT_MIN = 60;
/** Turns whose page counts are kept (a Turn's reads end with it; the oldest are forgotten). */
const COUNTED_TURNS_KEPT = 512;

const SESSION_VIEW =
  'Read the rest in the Session view (the owner can open it from the Specification).';

/**
 * `workflow.previous` (ADR 0036): one bounded page of the conversation of an interrupted attempt the
 * Turn's attempt continues. Which attempts those are is the Engine's (`chain`, from the run records
 * of the Turn's own attempt); the agent's `agentAttemptId` only selects within them. Only entries of
 * the Turns that attempt's journal bound are shown, newest first; a SpecFlow brief is one line, tool
 * work is its operation names and states, and no content reference, Work id or tool input or output
 * is ever copied. At most {@link AGENT_PREVIOUS_LIMITS} per page and per attempt in a Turn.
 */
export function createBrokerPrevious(options: {
  chain(attemptId: string): Promise<AgentPreviousChain>;
  /** The Session store; absent while Sessions are off. */
  store(): PreviousSessionStore | undefined;
}) {
  /** Pages read per Turn (invocation) and previous attempt. */
  const counts = new Map<string, Map<string, number>>();

  function counted(invocationId: string): Map<string, number> {
    let found = counts.get(invocationId);
    if (!found) {
      found = new Map();
      counts.set(invocationId, found);
      for (const oldest of counts.keys()) {
        if (counts.size <= COUNTED_TURNS_KEPT) {
          break;
        }

        counts.delete(oldest);
      }
    }

    return found;
  }

  const refused = (
    reason: string,
    message: string,
    code = 'AGENT_SCOPE_REFUSED',
  ): PreviousReadResult => ({
    ok: false,
    code,
    message,
    details: { reason, operation: 'workflow.previous' },
  });

  return {
    async read(
      binding: CapabilityBinding,
      input: { readonly agentAttemptId?: string; readonly before?: string },
    ): Promise<PreviousReadResult> {
      const own = binding.scope.attempt;
      if (own === undefined) {
        return refused('no-attempt', `This Turn has no agent attempt. ${SESSION_VIEW}`);
      }

      const chain = await options.chain(own.attemptId);
      if (!chain.admitted) {
        return refused(chain.reason, chain.message);
      }

      const selected =
        input.agentAttemptId === undefined
          ? chain.attempts[0]
          : chain.attempts.find((entry) => entry.agentAttemptId === input.agentAttemptId);
      if (!selected) {
        return refused(
          'not-in-chain',
          `That attempt is not one this attempt continues. It may read only: ${chain.attempts
            .map((entry) => entry.agentAttemptId)
            .join(', ')}.`,
        );
      }

      const pages = counted(binding.invocationId);
      const read = pages.get(selected.agentAttemptId) ?? 0;
      if (read >= AGENT_PREVIOUS_LIMITS.pagesPerAttempt) {
        return refused(
          'page-limit',
          `This Turn has read ${String(read)} pages of that attempt, the most it may. ${SESSION_VIEW}`,
        );
      }

      const store = options.store();
      if (!store) {
        return refused(
          'sessions-off',
          `Sessions are off in this Runtime, so the previous conversation cannot be read here.`,
          'AGENT_BROKER_UNAVAILABLE',
        );
      }

      let found: { entries: ConversationEntry[]; before?: string };
      try {
        found = await ownEntries(store, binding, selected, input.before);
      } catch (error) {
        if (error instanceof SessionError) {
          return refused(
            error.code.toLowerCase(),
            error.code === 'SESSION_CURSOR_INVALID' || error.code === 'SESSION_CURSOR_EXPIRED'
              ? 'The --before cursor is not one this Turn read for that attempt (or it expired); read again without it.'
              : `The previous attempt's Session cannot be read (${error.code}). ${SESSION_VIEW}`,
            error.code,
          );
        }

        throw error;
      }

      // A page with none of the attempt's entries uses none of the budget; each read still looks
      // through at most a bounded number of store pages.
      const countedPages = found.entries.length > 0 ? read + 1 : read;
      pages.set(selected.agentAttemptId, countedPages);

      return {
        ok: true,
        page: {
          attempt: attemptOf(selected),
          chain: chain.attempts.map(attemptOf),
          chainTotal: chain.total,
          entries: bounded(found.entries.map(entryOf)),
          ...(found.before !== undefined ? { before: found.before } : {}),
          page: countedPages,
          pagesLeft: AGENT_PREVIOUS_LIMITS.pagesPerAttempt - countedPages,
        },
      };
    },
  };
}

export type BrokerPrevious = ReturnType<typeof createBrokerPrevious>;

const attemptOf = (attempt: PreviousAgentAttempt): AgentPreviousPage['attempt'] => ({
  agentAttemptId: attempt.agentAttemptId,
  step: attempt.step,
  attempt: attempt.attempt,
  provider: attempt.provider,
  ...(attempt.model !== undefined ? { model: attempt.model } : {}),
});

/**
 * The attempt's own entries, newest first, from the first store page (older than `before`) that
 * holds any, looking through at most {@link STORE_PAGES_PER_READ} pages. The store's cursors are
 * bound to the Session and to this Turn (`actor`), so a cursor of another attempt or Turn is refused.
 */
async function ownEntries(
  store: PreviousSessionStore,
  binding: CapabilityBinding,
  attempt: PreviousAgentAttempt,
  before: string | undefined,
): Promise<{ entries: ConversationEntry[]; before?: string }> {
  const turns = new Set(attempt.turnIds);
  const actor = `agent-turn:${binding.invocationId}`;
  let cursor = before;
  for (let read = 0; read < STORE_PAGES_PER_READ; read += 1) {
    const page: ConversationPage =
      cursor === undefined
        ? (
            await store.call<{ snapshot: ConversationPage }>({
              op: 'snapshot',
              sessionId: attempt.sessionId,
              actor,
            })
          ).snapshot
        : await store.call<ConversationPage>({
            op: 'history',
            sessionId: attempt.sessionId,
            actor,
            before: cursor,
            limit: AGENT_PREVIOUS_LIMITS.entries,
          });
    // Whoever may view the Session reads its answer: a limit is only for who may view limits.
    const entries = withoutLimitErrors(
      page.entries.filter((entry) => turns.has(entry.turnId)),
    ).reverse();
    cursor = page.history.hasOlder ? page.history.before : undefined;
    if (entries.length > 0 || cursor === undefined) {
      return { entries, ...(cursor !== undefined ? { before: cursor } : {}) };
    }
  }

  return { entries: [], ...(cursor !== undefined ? { before: cursor } : {}) };
}

/** One stored entry as the previous attempt's record: never a content reference, Work id or tool data. */
function entryOf(entry: ConversationEntry): AgentPreviousEntry {
  const base = { turnId: entry.turnId, at: entry.createdAt };
  const text = {
    text: entry.text.text,
    ...(entry.text.complete ? {} : { cut: true as const }),
  };
  switch (entry.kind) {
    case 'request': {
      const origin = entry.origin;
      // The owner's own words, or SpecFlow's words for their answer to a Task change.
      if (origin?.kind !== 'specflow-step-brief') {
        return { ...base, kind: 'owner', ...text };
      }

      const subject = origin.task ? ` of Task ${origin.task.id}` : '';

      return {
        ...base,
        kind: 'brief',
        text: `SpecFlow's brief${origin.continuation ? ' continuing' : ' starting'} step "${origin.step.title}" (${origin.step.id}), attempt ${String(origin.attempt)}${subject}${origin.ownerNote !== undefined ? ', with a note from the owner' : ''}.`,
      };
    }

    case 'work-summary':
      return {
        ...base,
        kind: 'tool-work',
        ...(entry.digest
          ? {
              tools: {
                opened: { ...entry.digest.opened },
                ...(entry.digest.failed ? { failed: { ...entry.digest.failed } } : {}),
              },
            }
          : {}),
      };
    case 'outcome':
      return {
        ...base,
        kind: 'outcome',
        ...text,
        ...(entry.error
          ? {
              error: {
                code: entry.error.code,
                ...(entry.error.reason !== undefined ? { reason: entry.error.reason } : {}),
              },
            }
          : {}),
      };
    case 'commentary':
    case 'answer':
      return {
        ...base,
        kind: entry.kind,
        ...text,
        ...(entry.notice ? { notice: entry.notice.severity } : {}),
      };
  }
}

const bytesOf = (value: unknown): number => Buffer.byteLength(JSON.stringify(value), 'utf8');

/** `text` cut at `max` characters (never inside a surrogate pair). */
function cut(entry: AgentPreviousEntry, max: number): AgentPreviousEntry {
  if (entry.text === undefined || entry.text.length <= max) {
    return entry;
  }

  return { ...entry, text: Array.from(entry.text).slice(0, max).join(''), cut: true };
}

/**
 * The entries within the page budget: each text cut at {@link ENTRY_TEXT_MAX} characters, then at
 * half that until the page fits `pageBytes` (40 entries at the smallest cut always fit).
 */
export function bounded(entries: readonly AgentPreviousEntry[]): AgentPreviousEntry[] {
  const shown = entries.slice(0, AGENT_PREVIOUS_LIMITS.entries);
  for (let max = ENTRY_TEXT_MAX; ; max = Math.floor(max / 2)) {
    const page = shown.map((entry) => cut(entry, max));
    if (bytesOf(page) <= AGENT_PREVIOUS_LIMITS.pageBytes || max <= ENTRY_TEXT_MIN) {
      return page;
    }
  }
}
