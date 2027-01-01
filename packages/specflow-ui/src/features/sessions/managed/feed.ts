import type {
  SessionSnapshot,
  StartTurn,
  SelectSessionMode,
  RespondInteraction,
  SessionChange,
  ReconcileTurnResult,
} from '@nevo/specflow-contracts/sessions';
import { artifactAddress, utf8Bytes, SessionLimits } from '@nevo/specflow-contracts/sessions';
import { isApiError, type ApiErrorKind } from '../../../api';
import { writeOutcomeUnknown } from '../../../shared/http/apiErrorCode';
import { sendRetained, type RequestAttempt } from '../../../shared/operations/retainedRequest';
import { parseAnswerMessage } from './artifacts/answer/answerMessage';
import type { AgentUnavailableOption } from '@nevo/specflow-contracts/workflow';
import { refusalReason, refusedAgent, sessionErrorCode, type ManagedSessionsApi } from './api';
import {
  applySessionEvent,
  conversationWindow,
  mergeEntries,
  prependHistory,
  withWaitingMessages,
} from './model';
import {
  isSentRequest,
  outgoingMessage,
  withArrived,
  withoutSent,
  withSent,
  type ConversationPoint,
  type OutgoingMessage,
} from './outgoingMessages';
import { newId } from '../../../shared/ids/newId';

/** An interaction answer without its idempotency key, which the feed retains. */
export type RespondAnswer = RespondInteraction extends infer T
  ? T extends unknown
    ? Omit<T, 'requestId'>
    : never
  : never;
export interface FeedState {
  snapshot?: SessionSnapshot;
  connection: 'loading' | 'connected' | 'reconnecting' | 'error';
  historyBusy: boolean;
  historyError: boolean;
  commandBusy: boolean;
  /**
   * Another view's command on the Session's agent attempt is in flight (the workflow step notice's
   * Resume agent, `holdAttempt`): the Composer sends nothing meanwhile, so the two never race to
   * continue the same attempt.
   */
  attemptHeld: boolean;
  /**
   * Another view says the Session's agent attempt cannot be continued now (the workflow step
   * notice shows why, `blockAttempt`): its short reason. A new message to the stopped attempt is
   * not sent meanwhile; typing stays possible, and so does the retry of a kept request.
   */
  attemptBlocked?: string;
  /**
   * Another view says the stopped agent attempt waits for the owner's answer (the workflow step
   * notice, `expectAnswer`): the Composer asks for it and names its button Send.
   */
  answerExpected: boolean;
  commandError: boolean;
  /** True when the last interaction `respond()` failed (isolated from general `commandError`). */
  respondError?: boolean;
  /**
   * Why the last Send was not delivered, said in the Composer: `unconfirmed` while the exact
   * request is kept (its answer was lost or timed out; the server may still run it, a retry with
   * the same request id runs it at most once), `too-long` for a message over the limit, otherwise
   * the Runtime's refusal code (a definite refusal: the request is released, the draft kept).
   */
  sendFailure?: string;
  /** Why the agent could not continue its attempt with that Send, when the refusal says it. */
  sendRefusal?: AgentUnavailableOption;
  /** The last answer the Runtime took for each artifact version, by its address, in this view. */
  answers: Readonly<Record<string, SentAnswer>>;
  /** The reader has scrolled away from the bottom (drives the "Jump to latest" pill). */
  away: boolean;
  /**
   * The loaded window no longer reaches the live end (older history pushed the newest entries
   * out, or the reader was away while newer ones arrived): live entries are not applied until
   * `latest()`. Independent of where the reader scrolled.
   */
  detached: boolean;
  /** Entries newer than the loaded window were dropped while `detached`. */
  hasNew: boolean;
  /** The Turn the Session's Work history belongs to: in flight, else the newest known. */
  latestTurnId?: string;
  /**
   * The retained Turn record exists but cannot be read. It may hold a command whose acknowledgement
   * was lost, so it blocks sending until `discardPending()` is chosen explicitly.
   */
  pendingUnreadable: boolean;
  draft: string;
  /**
   * A Send waits for its answer: its message is out of `draft`, which takes the next one, and in
   * `outgoing`. A Send that fails puts it back in front of what was typed meanwhile.
   */
  sending: boolean;
  /**
   * The messages sent here that the snapshot does not have yet, oldest first: from the press until
   * the Runtime's copy arrives, which may be before or after its answer, or until the Send fails.
   */
  outgoing: readonly OutgoingMessage[];
  /** Next-Turn model override; omitted inherits the Session's current model. */
  modelOverride?: string;
  /** Next-Turn effort override; omitted inherits the Session's current effort. */
  effortOverride?: string;
  /** Next-Turn work mode (engine mode + provider mode id); omitted inherits the Session's own. */
  workModeOverride?: Required<Pick<StartTurn, 'mode' | 'providerModeId'>>;
  pending?: StartTurn;
  /**
   * The Session read answered 404 `SESSION_NOT_FOUND`: it was deleted (elsewhere) or never
   * existed. Final for this feed.
   */
  notFound: boolean;
  /**
   * A send, an interaction answer or a retained start was refused with 409 `SESSION_ARCHIVED`
   * (archived in another view). Holds until the next Session projection (snapshot or `session`
   * change) says what the Session is now.
   */
  archivedRefusal: boolean;
  /** The user's check of the `unknown` Turn `turnId` (absent: nothing asked or it settled). */
  reconcile?: ReconcileState;
}
/** `refused`: nothing was sent; `unconfirmed`: nobody knows, and the exact request is kept. */
export type SendOutcome = 'sent' | 'refused' | 'unconfirmed';

export interface SentAnswer {
  readonly text: string;
  /** When it was first sent, ISO 8601. */
  readonly at: string;
}

/**
 * `pending`: the request is in flight. `settled`: the Runtime answered 200; it stays until the
 * stream moves the Turn out of `unknown` (nothing to press meanwhile). `noEvidence`: 409
 * `SESSION_RECOVERY_REQUIRED`, the Turn stays unknown and the next press is a new request.
 * `unconfirmed`: the answer was lost (network, 5xx); the next press reuses the same `requestId`.
 * `refused`: any other definite answer (403, 422, …), with its classified kind for the copy.
 */
export interface ReconcileState {
  readonly turnId: string;
  readonly status: 'pending' | 'settled' | 'noEvidence' | 'unconfirmed' | 'refused';
  readonly errorKind?: ApiErrorKind;
}
/**
 * What the Session stream says about telemetry: a committed `revision`, or `resync` after the feed
 * (re)loaded its snapshot (bootstrap, reconnect, replay gap), when invalidations may have been missed.
 */
export type TelemetrySignal =
  { readonly kind: 'revision'; readonly revision: number } | { readonly kind: 'resync' };
interface BrowserStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}
/** Where a Session's unsent Composer message is kept in the browser's storage, per signed-in owner. */
const SESSION_STORAGE_PREFIX = 'nevo:session:';
const INTERACTION_DRAFT_SUFFIX = ':interactionDraft';
const sessionStorageKey = (owner: string, sessionId: string) =>
  SESSION_STORAGE_PREFIX + owner + ':' + sessionId;

interface StoredAnswer {
  readonly optionIds: readonly string[];
  readonly text: string;
}

export interface InteractionDraft extends StoredAnswer {
  readonly activeIndex?: number;
  readonly additionalAnswers?: readonly StoredAnswer[];
}

function readStoredAnswer(value: unknown): StoredAnswer {
  const item = value as { optionIds?: unknown; text?: unknown } | null;

  return {
    optionIds: Array.isArray(item?.optionIds)
      ? item.optionIds.filter((id): id is string => typeof id === 'string')
      : [],
    text: typeof item?.text === 'string' ? item.text : '',
  };
}

export const EMPTY_INTERACTION_DRAFT: InteractionDraft = {
  optionIds: [],
  text: '',
};

/** Clears all persisted interaction drafts across sessions (used on logout or user switch). */
export function forgetInteractionDrafts(
  storage?: Pick<Storage, 'length' | 'key' | 'removeItem'>,
): void {
  if (!storage) {
    return;
  }

  try {
    const toRemove: string[] = [];
    for (let index = 0; index < storage.length; index += 1) {
      const candidate = storage.key(index);
      if (
        candidate &&
        candidate.startsWith(SESSION_STORAGE_PREFIX) &&
        candidate.endsWith(INTERACTION_DRAFT_SUFFIX)
      ) {
        toRemove.push(candidate);
      }
    }

    for (const candidate of toRemove) {
      storage.removeItem(candidate);
    }
  } catch {
    /* Storage may be unavailable in restricted contexts. */
  }
}

export function createSessionFeed(
  api: ManagedSessionsApi,
  sessionId: string,
  owner: string,
  storage?: BrowserStorage,
) {
  const key = sessionStorageKey(owner, sessionId);
  const read = (suffix: string) => {
    try {
      return storage?.getItem(key + suffix) ?? '';
    } catch {
      return '';
    }
  };

  const save = (suffix: string, value: string) => {
    try {
      if (value) {
        storage?.setItem(key + suffix, value);
      } else {
        storage?.removeItem(key + suffix);
      }
    } catch {
      /* Browser storage may be unavailable; current in-memory draft remains usable. */
    }
  };

  let pending: StartTurn | undefined;
  // What was known when the retained Send was first attempted in this view (absent after a reload):
  // a newer request entry is that Send arriving.
  let sentSince: ConversationPoint | undefined;
  /** The last request first sent in this view; `beside` the draft, when it did not come from there. */
  let attempted: { requestId: string; at: string; beside: boolean } | undefined;
  /** What of the draft is being sent: out of `draft` meanwhile, but not out of the stored one. */
  let sendingDraft: string | undefined;
  // `unreadable`: a record is there but malformed (explicit discard only); `unavailable`: the
  // storage itself cannot be read (blocks until it can).
  let retention: 'ready' | 'unreadable' | 'unavailable' = 'ready';
  let encodedPending: string | null | undefined;
  try {
    encodedPending = storage?.getItem(key + ':pending');
  } catch {
    retention = 'unavailable';
  }

  if (retention === 'ready' && encodedPending) {
    // An unreadable record may contain a dispatched command whose ACK was lost.
    // Do not overwrite it with a newly generated request ID.
    try {
      const value: unknown = JSON.parse(encodedPending);
      if (
        value &&
        typeof value === 'object' &&
        'message' in value &&
        typeof value.message === 'string' &&
        'requestId' in value &&
        typeof value.requestId === 'string'
      ) {
        pending = value as StartTurn;
      } else {
        retention = 'unreadable';
      }
    } catch {
      retention = 'unreadable';
    }
  }

  /** Drops the retained Turn record when it is still `encoded`; whether it is really gone. */
  const releaseRetained = (encoded?: string) => {
    try {
      if (encoded === undefined || storage?.getItem(key + ':pending') === encoded) {
        storage?.removeItem(key + ':pending');
      }

      return storage?.getItem(key + ':pending') === null;
    } catch {
      return false;
    }
  };

  // The newest conversation entry ordinal seen, so a late event for an older entry never moves
  // `latestTurnId` back.
  let latestOrdinal = -1;
  const newestEntry = (entries: readonly { ordinal: number; turnId?: string }[]) =>
    entries.reduce<{ ordinal: number; turnId?: string } | undefined>(
      (best, entry) => (!best || entry.ordinal >= best.ordinal ? entry : best),
      undefined,
    );
  /** The latest Turn after `entries`/`activeTurn` became known; an unchanged answer keeps `previous`. */
  const latestTurnAfter = (
    previous: string | undefined,
    entries: readonly { ordinal: number; turnId?: string }[],
    activeTurnId?: string,
  ) => {
    const newest = newestEntry(entries);
    let turnId = previous;
    if (newest?.turnId && newest.ordinal >= latestOrdinal) {
      latestOrdinal = newest.ordinal;
      turnId = newest.turnId;
    }

    return activeTurnId ?? turnId;
  };

  // After `latest()` the old window stays on screen until the next snapshot replaces it.
  let replaceOnNextSnapshot = false;
  const respondAttempt: { current: RequestAttempt<RespondInteraction> | null } = { current: null };
  let respondFor: string | undefined;
  // One request id per unknown Turn, kept only across an unconfirmed attempt.
  let reconcileAttempt: { turnId: string; requestId: string } | undefined;
  let reconcileToken = 0;
  // Commands of other views on the agent attempt in flight (`holdAttempt`).
  let holds = 0;
  // Reasons other views gave for blocking a new message to the attempt (`blockAttempt`).
  const blocks = new Map<symbol, string>();
  // Views that say the attempt waits for the owner's answer (`expectAnswer`).
  const answersExpected = new Set<symbol>();

  let state: FeedState = {
    connection: 'loading',
    historyBusy: false,
    historyError: false,
    commandBusy: false,
    attemptHeld: false,
    answerExpected: false,
    commandError: pending !== undefined,
    answers: {},
    away: false,
    detached: false,
    hasNew: false,
    pendingUnreadable: retention === 'unreadable',
    notFound: false,
    archivedRefusal: false,
    draft: read(':draft'),
    sending: false,
    outgoing: [],
    ...(pending ? { pending, sendFailure: 'unconfirmed' } : {}),
  };
  const listeners = new Set<() => void>();
  const workListeners = new Set<(turnId: string) => void>();
  const telemetryListeners = new Set<(signal: TelemetrySignal) => void>();
  const signalTelemetry = (signal: TelemetrySignal) => {
    for (const listener of telemetryListeners) {
      listener(signal);
    }
  };

  const artifactListeners = new Set<() => void>();
  const signalArtifacts = () => {
    for (const listener of artifactListeners) {
      listener();
    }
  };

  let controller: AbortController | undefined,
    generation = 0;
  const signalWork = (turnId: string) => {
    for (const listener of workListeners) {
      listener(turnId);
    }
  };

  function clearDraftIf(matches: (id: unknown) => boolean) {
    const raw = read(INTERACTION_DRAFT_SUFFIX);
    if (!raw) {
      return;
    }

    try {
      const parsed = JSON.parse(raw) as { interactionId?: unknown };
      if (!matches(parsed.interactionId)) {
        return;
      }
    } catch {
      // The record cannot be restored.
    }

    save(INTERACTION_DRAFT_SUFFIX, '');
  }

  // A burst of streamed changes reaches the listeners at most twice (`notifyStreamed`).
  let burst: ReturnType<typeof setTimeout> | undefined,
    unpublished = false;
  const update = (next: FeedState) => {
    // A Send's failure reason belongs to the error it explains; a cleared error clears it too.
    if (!next.commandError && next.sendFailure !== undefined) {
      next = { ...next };
      delete next.sendFailure;
      delete next.sendRefusal;
    }

    if (next.snapshot) {
      if (next.respondError && next.snapshot.interaction?.interactionId !== respondFor) {
        next = { ...next, respondError: false };
      }

      if (next.snapshot !== state.snapshot) {
        clearDraftIf((id) => id !== next.snapshot?.interaction?.interactionId);
      }
    }

    state = withArrived(next);
  };

  const publish = () => {
    unpublished = false;
    for (const listener of listeners) {
      listener();
    }
  };

  /** Commands, snapshot loads and connection changes: the listeners see the state at once. */
  const notify = (next: FeedState) => {
    update(next);
    publish();
  };

  /**
   * A streamed change: the state is current at once. The first change of a burst is published at
   * once, the rest of it together when the task ends: every frame of one received chunk (a replay,
   * or what a frozen background tab buffered) is applied before the next task, so the conversation
   * renders twice instead of once per event. A timer, not an animation frame, which a hidden tab
   * never runs.
   */
  const notifyStreamed = (next: FeedState) => {
    update(next);
    if (burst) {
      unpublished = true;

      return;
    }

    publish();
    burst = setTimeout(() => {
      burst = undefined;
      if (unpublished) {
        publish();
      }
    }, 0);
  };

  function apply(event: SessionChange) {
    if (!state.snapshot) {
      return;
    }

    let incoming = event;
    let detached = state.detached;
    let dropped = false;
    if (event.kind === 'conversation') {
      const existing = new Set(state.snapshot.entries.map((e) => e.id));
      const added = event.changes.entries.filter((e) => !existing.has(e.id)).length;
      // A reader who is away keeps the window they are reading once it would outgrow its bound.
      detached ||= state.away && existing.size + added > conversationWindow;
      if (detached) {
        const kept = event.changes.entries.filter((e) => existing.has(e.id));
        dropped = kept.length < event.changes.entries.length;
        incoming = { ...event, changes: { ...event.changes, entries: kept } };
      }
    }

    const wasUnavailable =
      state.snapshot.session.readiness === 'unavailable' ||
      state.snapshot.session.readiness === 'unknown';
    const changed = applySessionEvent(state.snapshot, incoming);
    // A detached window does not get the entry that says a message was delivered.
    const snapshot = detached ? changed : withWaitingMessages(changed, state.snapshot);
    const activeTurnId =
      event.kind === 'turn'
        ? event.changes.turn.turnId
        : 'projection' in event.changes
          ? event.changes.projection?.activeTurn?.turnId
          : undefined;
    notifyStreamed({
      ...state,
      snapshot,
      connection: 'connected',
      // The Session's own projection now says whether it is archived.
      archivedRefusal: event.kind === 'session' ? false : state.archivedRefusal,
      detached,
      hasNew: state.hasNew || dropped,
      latestTurnId: latestTurnAfter(
        state.latestTurnId,
        event.kind === 'conversation' ? event.changes.entries : [],
        activeTurnId,
      ),
    });
    // A Turn that ended in a provider loss can leave its provider marked for a recheck, which
    // the Runtime runs only on a catalogue read: without one the Composer would stay disabled
    // until a reload. The manager's feed asks once per such Turn change, or once when a later
    // projection first turns an idle Session's provider unavailable (either order); a provider
    // that is really unavailable stays so, and the reload is a snapshot, not an event: no loop.
    if (
      (event.kind === 'turn' || !wasUnavailable) &&
      !snapshot.activeTurn &&
      (snapshot.session.readiness === 'unavailable' || snapshot.session.readiness === 'unknown') &&
      snapshot.session.capabilities.manage
    ) {
      void recheckProvider();
    }

    const changedTurn =
      event.kind === 'work'
        ? event.changes.turnId
        : event.kind === 'turn'
          ? event.changes.turn.turnId
          : event.kind === 'interaction'
            ? event.changes.projection.activeTurn?.turnId
            : undefined;
    if (changedTurn) {
      signalWork(changedTurn);
    }

    if (event.kind === 'telemetry') {
      signalTelemetry({ kind: 'revision', revision: event.changes.telemetryRevision });
    }

    if (event.kind === 'artifacts') {
      signalArtifacts();
    }
  }

  /**
   * The generation of the reads that bring the Session's agent attempts (a Session read on resync,
   * or {@link refreshAttempt}): only the latest one started applies them, an earlier one answering
   * later holds older attempts.
   */
  let attemptReads = 0;

  /** `session` with the agent attempts of `source` (the open one and the step attempts). */
  function withAttemptsOf(
    session: SessionSnapshot['session'],
    source: SessionSnapshot['session'],
  ): SessionSnapshot['session'] {
    const { agentAttempt: _agent, stepAttempts: _steps, ...rest } = session;
    const { taskChange: _taskChange, ...capabilities } = session.capabilities;
    const { taskChange } = source.capabilities;

    return {
      ...rest,
      capabilities: { ...capabilities, ...(taskChange === undefined ? {} : { taskChange }) },
      ...(source.agentAttempt ? { agentAttempt: source.agentAttempt } : {}),
      ...(source.stepAttempts ? { stepAttempts: source.stepAttempts } : {}),
    };
  }

  /**
   * `shown` with what a read older than it still knows better: the step attempts, which no live
   * change carries, and a message waiting for the same open attempt, which no change announces.
   */
  function withOlderAttemptsRead(
    shown: SessionSnapshot,
    { agentAttempt, stepAttempts }: SessionSnapshot['session'],
  ): SessionSnapshot {
    const { stepAttempts: _steps, ...rest } = shown.session;
    const next = { ...shown, session: { ...rest, ...(stepAttempts ? { stepAttempts } : {}) } };

    // A detached window does not have the entry that says a message was delivered.
    return agentAttempt && !state.detached
      ? withWaitingMessages(next, { ...shown, session: { ...rest, agentAttempt } })
      : next;
  }

  async function run(signal: AbortSignal, token: number) {
    try {
      while (!signal.aborted && token === generation) {
        const attemptsRead = ++attemptReads;
        const accepted = new Set(
          state.outgoing.flatMap((message) => (message.turnId ? [message.entry.id] : [])),
        );
        const read = await api.snapshot(sessionId, signal);
        if (signal.aborted || token !== generation) {
          return;
        }

        // A later attempts read started meanwhile: the attempts shown are at least as new.
        const fresh =
          attemptsRead === attemptReads || !state.snapshot
            ? read
            : { ...read, session: withAttemptsOf(read.session, state.snapshot.session) };

        // After `latest()` the window is replaced outright by the live end.
        const old = replaceOnNextSnapshot ? undefined : state.snapshot;
        replaceOnNextSnapshot = false;
        const entries = old ? mergeEntries(old.entries, fresh.entries) : fresh.entries;
        const gap =
          old?.entries.length &&
          fresh.entries.length &&
          fresh.entries[0]!.ordinal > old.entries.at(-1)!.ordinal + 1;
        const outgrown = entries.length > conversationWindow;
        // A detached window, or one a reader who is away would lose (a gap, or too many entries),
        // stays as it is: only the entries already shown take their newer revisions.
        const keep = !!old && (state.detached || (state.away && (!!gap || outgrown)));
        let snapshot: SessionSnapshot;
        let hasNew = state.hasNew;
        if (old && keep) {
          const revised = new Map(fresh.entries.map((entry) => [entry.id, entry]));
          snapshot = {
            ...fresh,
            entries: old.entries.map((entry) => {
              const newer = revised.get(entry.id);

              return newer && newer.revision > entry.revision ? newer : entry;
            }),
            history: old.history,
          };
          const shown = new Set(old.entries.map((entry) => entry.id));
          hasNew ||= fresh.entries.some((entry) => !shown.has(entry.id));
        } else {
          snapshot = old && !gap && !outgrown ? { ...fresh, entries, history: old.history } : fresh;
        }

        // The events since the last view may have changed the Work of any Turn the new snapshot
        // shows, or of the Turn that was latest and ended meanwhile: an open Work view reads its
        // Turn again.
        const changedTurns = new Set([
          ...(state.latestTurnId ? [state.latestTurnId] : []),
          ...(fresh.activeTurn ? [fresh.activeTurn.turnId] : []),
          ...fresh.entries.flatMap((entry) => (entry.turnId ? [entry.turnId] : [])),
        ]);
        latestOrdinal = -1;
        const arrived = withArrived({ snapshot, outgoing: state.outgoing });
        notify({
          ...state,
          snapshot: arrived.snapshot,
          connection: 'connected',
          archivedRefusal: false,
          detached: keep,
          hasNew,
          // Accepted before this read, so it has them, if only in its older history.
          outgoing: keep
            ? arrived.outgoing
            : arrived.outgoing.filter((message) => !accepted.has(message.entry.id)),
          latestTurnId: latestTurnAfter(
            state.latestTurnId,
            fresh.entries,
            fresh.activeTurn?.turnId,
          ),
        });
        signalTelemetry({ kind: 'resync' });
        signalArtifacts();
        for (const turnId of changedTurns) {
          signalWork(turnId);
        }

        if (
          !old &&
          !snapshot.activeTurn &&
          snapshot.session.readiness === 'unknown' &&
          snapshot.session.capabilities.manage
        ) {
          void recheckProvider();
        }

        let restart = false;
        for await (const event of api.watch(sessionId, fresh.eventSeq, signal, () => {
          if (token === generation) {
            notify({ ...state, connection: 'reconnecting' });
          }
        })) {
          if (signal.aborted || token !== generation) {
            return;
          }

          if (!event) {
            restart = true;
            break;
          }

          if (
            state.snapshot &&
            event.sessionId === sessionId &&
            event.eventSeq > state.snapshot.eventSeq + 1
          ) {
            restart = true;
            break;
          }

          apply(event);
          if (!state.detached && (state.snapshot?.entries.length ?? 0) > conversationWindow) {
            restart = true;
            break;
          }
        }

        if (!restart) {
          return;
        }
      }
    } catch (error) {
      if (!signal.aborted && token === generation) {
        // A deleted Session closes its stream; the reconnect (or the next snapshot read) answers
        // 404. Nothing is left to reconnect to.
        notify(
          sessionErrorCode(error) === 'SESSION_NOT_FOUND'
            ? { ...state, connection: 'error', notFound: true }
            : { ...state, connection: 'error' },
        );
      }
    }
  }

  const conversationPoint = (): ConversationPoint => ({
    ordinal: latestOrdinal,
    messageIds: new Set(
      state.snapshot?.session.agentAttempt?.messages.map((message) => message.messageId),
    ),
  });
  /**
   * For a request retained before a reload, which may have arrived: the newest request is its copy
   * when it says the same.
   */
  const beforeNewestRequest = (): ConversationPoint => ({
    ordinal: (state.snapshot?.entries.findLast(isSentRequest)?.ordinal ?? latestOrdinal + 1) - 1,
    messageIds: new Set(),
  });

  /** An answer to an artifact is no part of the draft, unless it was put there after a reload. */
  const isBesideDraft = ({ requestId, message }: StartTurn) =>
    (attempted?.requestId === requestId && attempted.beside) ||
    (!!parseAnswerMessage(message) && withoutSent(message, state.draft) === state.draft);

  /**
   * `workModeDefault`: the work mode the Composer shows when nothing is picked but which the Session
   * would not inherit by itself (the catalogue default), so what is shown is what is sent.
   *
   * `message` is sent in place of the draft, which stays as it is: an answer to an artifact.
   */
  async function send(
    workModeDefault?: FeedState['workModeOverride'],
    message?: string,
  ): Promise<SendOutcome> {
    if (state.commandBusy || state.attemptHeld || (message !== undefined && state.pending)) {
      return 'refused';
    }

    // A message to the open agent attempt keeps the attempt's agent, model and work mode.
    const attempt = state.snapshot?.session.agentAttempt?.open
      ? state.snapshot.session.agentAttempt
      : undefined;
    // A new message would continue a stopped attempt another view says cannot be continued now.
    if (
      !state.pending &&
      attempt &&
      !state.snapshot?.activeTurn &&
      state.attemptBlocked !== undefined
    ) {
      return 'refused';
    }

    const request =
      state.pending ??
      (attempt
        ? ({
            requestId: newId(),
            message: message ?? state.draft,
            agentAttempt: { attemptId: attempt.attemptId },
            // The Runtime journals this with the owner message. If the running Turn is ending,
            // that captured mode decides the later queued continuation even after another change.
            ...(state.snapshot?.session.mode ? { mode: state.snapshot.session.mode } : {}),
            ...(state.snapshot?.session.providerModeId
              ? { providerModeId: state.snapshot.session.providerModeId }
              : {}),
          } satisfies StartTurn)
        : ({
            requestId: newId(),
            message: message ?? state.draft,
            ...(state.modelOverride ? { modelId: state.modelOverride } : {}),
            ...(state.effortOverride ? { effort: state.effortOverride } : {}),
            ...(state.workModeOverride ?? workModeDefault),
          } satisfies StartTurn));
    if (!request.message.trim()) {
      return 'refused';
    }

    if (utf8Bytes(request.message) > SessionLimits.messageBytes) {
      notify({ ...state, commandError: true, sendFailure: 'too-long' });

      return 'refused';
    }

    if (!state.pending) {
      attempted = {
        requestId: request.requestId,
        at: new Date().toISOString(),
        beside: message !== undefined,
      };
    }

    try {
      if (!storage || retention !== 'ready') {
        throw new Error('Pending command storage is unavailable.');
      }

      const encoded = JSON.stringify(request);
      const retained = storage.getItem(key + ':pending');
      if (retained && retained !== encoded) {
        throw new Error('Another command is retained.');
      }

      storage.setItem(key + ':pending', encoded);
      if (storage.getItem(key + ':pending') !== encoded) {
        throw new Error('Pending command retention could not be confirmed.');
      }
    } catch {
      notify({ ...state, pending: request, commandError: true, sendFailure: 'unconfirmed' });

      return 'unconfirmed';
    }

    sentSince ??= state.pending ? undefined : conversationPoint();
    sendingDraft = isBesideDraft(request) ? undefined : request.message;
    // The stored draft keeps the message in front until it is accepted, for a view opened meanwhile.
    notify({
      ...state,
      pending: request,
      sending: true,
      outgoing: [
        ...state.outgoing,
        outgoingMessage(request, sentSince ?? beforeNewestRequest(), !!state.snapshot?.activeTurn),
      ],
      draft: sendingDraft === undefined ? state.draft : withoutSent(sendingDraft, state.draft),
      commandBusy: true,
      commandError: false,
    });
    try {
      const started = await api.start(sessionId, request);
      sentSince = undefined;
      // Keep the exact command retryable until its durable record is gone.
      // Acknowledgement alone must not let a newer command replace this record.
      if (storage.getItem(key + ':pending') === JSON.stringify(request)) {
        storage.removeItem(key + ':pending');
      }

      if (storage.getItem(key + ':pending') !== null) {
        throw new Error('Pending command cleanup could not be confirmed.');
      }

      if (sendingDraft !== undefined) {
        save(':draft', withoutSent(sendingDraft, read(':draft')));
        sendingDraft = undefined;
      }

      const next: FeedState = {
        ...state,
        sending: false,
        outgoing: state.outgoing.map((message) =>
          message.entry.id === request.requestId
            ? {
                ...message,
                turnId: started.turnId,
                queued: started.delivery ? started.delivery !== 'continued' : message.queued,
              }
            : message,
        ),
        commandBusy: false,
      };
      // Whichever way it got here: at once, by a retry, or by a check of a lost acknowledgement.
      const answer = parseAnswerMessage(request.message);
      if (answer) {
        const at =
          attempted?.requestId === request.requestId ? attempted.at : new Date().toISOString();
        next.answers = {
          ...state.answers,
          [artifactAddress(answer.artifactId, answer.version)]: { text: answer.text, at },
        };
      }

      delete next.pending;
      notify(next);
      if (started.delivery === 'queued' || started.delivery === 'delivered') {
        // No Session change says so: the attempt's messages are read again, so the message shows
        // Queued until the agent's conversation shows it Delivered.
        void refreshAttempt();
      }

      return 'sent';
    } catch (error) {
      // A definite refusal (the server saw the command and said no) could never succeed when
      // replayed, so the Composer is released: the draft and overrides stay editable, the error
      // stays visible. Any answer that leaves the outcome open keeps the exact command.
      const code = sessionErrorCode(error);
      const archived = code === 'SESSION_ARCHIVED';
      // A start the Runtime refused for recovery committed nothing (its admission is one
      // transaction; a replay of an applied request answers with its Turn): a definite refusal.
      const definite = code === 'SESSION_RECOVERY_REQUIRED' || !writeOutcomeUnknown(error);
      const next: FeedState = {
        ...state,
        sending: false,
        outgoing: state.outgoing.filter((message) => message.entry.id !== request.requestId),
        draft: sendingDraft === undefined ? state.draft : withSent(sendingDraft, state.draft),
        commandBusy: false,
        // Archived elsewhere: a definite refusal with its own note, not the retry copy.
        commandError: !archived,
        archivedRefusal: archived || state.archivedRefusal,
      };
      sendingDraft = undefined;
      const released = definite && releaseRetained(JSON.stringify(request));
      if (released) {
        delete next.pending;
        sentSince = undefined;
      }

      if (!archived) {
        const reason = refusalReason(error);
        next.sendFailure = released
          ? reason === 'mode-model-unsupported' ||
            reason === 'checkout-write-locked-no-readonly' ||
            reason === 'agent-attempt-closed' ||
            reason === 'agent-attempt-refused' ||
            reason === 'agent-outcome-unknown'
            ? reason
            : (code ?? 'refused')
          : 'unconfirmed';
        const refusal = released ? refusedAgent(error) : undefined;
        if (refusal) {
          next.sendRefusal = refusal;
        }
      }

      notify(next);

      return released || archived ? 'refused' : 'unconfirmed';
    }
  }

  /**
   * Reads the Session's agent attempts again, nothing else: the open one (its waiting messages) and
   * the step attempts with the Turns that finished them.
   */
  async function refreshAttempt() {
    // Only the latest read applies ({@link attemptReads}).
    const read = ++attemptReads;
    try {
      const fresh = await api.snapshot(sessionId);
      if (read !== attemptReads || !state.snapshot) {
        return;
      }

      if (fresh.eventSeq < state.snapshot.eventSeq) {
        // Read before a live change already shown, which has the newer attempt.
        notify({ ...state, snapshot: withOlderAttemptsRead(state.snapshot, fresh.session) });

        return;
      }

      const session = withAttemptsOf(state.snapshot.session, fresh.session);
      const nextSnapshot: SessionSnapshot = { ...state.snapshot, session };
      if (fresh.checkoutWriteLock) {
        nextSnapshot.checkoutWriteLock = fresh.checkoutWriteLock;
      } else {
        delete nextSnapshot.checkoutWriteLock;
      }

      notify({ ...state, snapshot: nextSnapshot });
    } catch {
      // The next Session read says it.
    }
  }

  let lockReads = 0;
  /** Re-reads only the advisory checkout write-lock state while the Session stays open. */
  async function refreshCheckoutLock() {
    if (!state.snapshot || state.snapshot.session.archivedAt || state.snapshot.activeTurn) {
      return;
    }

    const read = ++lockReads;
    try {
      const fresh = await api.snapshot(sessionId);
      if (read !== lockReads || !state.snapshot) {
        return;
      }

      const prev = state.snapshot.checkoutWriteLock;
      const next = fresh.checkoutWriteLock;
      if (
        prev?.active === next?.active &&
        prev?.readOnlyFallback === next?.readOnlyFallback &&
        prev?.gitOperation?.kind === next?.gitOperation?.kind &&
        prev?.gitOperation?.startedBy === next?.gitOperation?.startedBy
      ) {
        return;
      }

      const nextSnapshot: SessionSnapshot = { ...state.snapshot };
      if (next) {
        nextSnapshot.checkoutWriteLock = next;
      } else {
        delete nextSnapshot.checkoutWriteLock;
      }

      notify({ ...state, snapshot: nextSnapshot });
    } catch {
      // Advisory only; keep last known state until the next read.
    }
  }

  /**
   * The way out of a Send whose answer was lost (`unconfirmed`): re-reads the Session. When the
   * message arrived (a Turn runs, or a newer request entry is there) the same request is sent again,
   * which only confirms it (it never runs twice); when it did not, the request is dropped and its
   * message is the draft again, unless it came from an artifact. A read that fails keeps the request.
   */
  async function checkUnconfirmed() {
    const request = state.pending;
    if (!request || state.commandBusy) {
      return;
    }

    notify({ ...state, commandBusy: true });
    let fresh: SessionSnapshot;
    try {
      fresh = await api.snapshot(sessionId);
    } catch {
      notify({ ...state, commandBusy: false, commandError: true, sendFailure: 'unconfirmed' });

      return;
    }

    // Without the pre-send ordinal (`sentSince` is lost across a reload), we cannot tell whether
    // an active Turn or recent message belongs to this `requestId`. Keep `pending` so the owner
    // decides whether to retry (`send`) or discard (`discardPending`).
    const since = sentSince;
    if (since === undefined) {
      notify({ ...state, commandBusy: false, commandError: true, sendFailure: 'unconfirmed' });

      return;
    }

    const requests = fresh.entries.filter(isSentRequest);
    const arrived = !!fresh.activeTurn || requests.some((entry) => entry.ordinal > since.ordinal);
    notify({ ...state, commandBusy: false });
    if (arrived) {
      await send();

      return;
    }

    if (!releaseRetained(JSON.stringify(request))) {
      notify({ ...state, commandError: true, sendFailure: 'unconfirmed' });

      return;
    }

    sentSince = undefined;
    const next: FeedState = {
      ...state,
      commandError: false,
      // An answer to an artifact goes to an empty draft only, and only after a reload: its proposal
      // may no longer say it.
      draft: isBesideDraft(request)
        ? state.draft || (attempted?.requestId === request.requestId ? '' : request.message)
        : withSent(request.message, withoutSent(request.message, state.draft)),
    };
    delete next.pending;
    notify(next);
  }

  function connect() {
    controller?.abort();
    controller = new AbortController();
    const token = ++generation;
    notify({
      ...state,
      historyBusy: false,
      connection: state.snapshot ? 'reconnecting' : 'loading',
    });
    void run(controller.signal, token);

    return () => {
      if (token === generation) {
        generation++;
        controller?.abort();
      }
    };
  }

  /** Reads the provider catalogue (the Runtime rechecks the provider), then reloads the Session. */
  async function recheckProvider() {
    if (state.commandBusy) {
      return;
    }

    const token = generation;
    notify({ ...state, commandBusy: true, commandError: false });
    try {
      // Read for this Session: rechecking its provider is its manager's action.
      await api.providers({ sessionId }, controller?.signal);
      notify({ ...state, commandBusy: false });
      if (token !== generation) {
        return;
      }

      connect();
    } catch {
      notify({
        ...state,
        commandBusy: false,
        commandError: token === generation ? true : state.commandError,
      });
    }
  }

  return {
    getSnapshot: () => state,
    subscribe: (listener: () => void) => {
      listeners.add(listener);

      return () => listeners.delete(listener);
    },
    /** Telemetry invalidations from this feed's own stream (no second stream per panel). */
    subscribeTelemetry: (listener: (signal: TelemetrySignal) => void) => {
      telemetryListeners.add(listener);

      return () => {
        telemetryListeners.delete(listener);
      };
    },
    /** The Session's artifacts changed, or may have while the stream was away. */
    subscribeArtifacts: (listener: () => void) => {
      artifactListeners.add(listener);

      return () => {
        artifactListeners.delete(listener);
      };
    },
    subscribeWork(listener: (turnId: string) => void) {
      workListeners.add(listener);

      return () => workListeners.delete(listener);
    },
    connect,
    /**
     * Reads the Session's agent attempts again (`stepAttempts`, `agentAttempt`): a view that needs
     * the Turn that finished an attempt the last read did not know as ended yet.
     */
    refreshAttempts: refreshAttempt,
    refreshCheckoutLock: () => void refreshCheckoutLock(),
    /**
     * Another view sends a command on the Session's agent attempt: the Composer sends nothing until
     * every hold is released (each release acts once).
     */
    holdAttempt() {
      holds += 1;
      notify({ ...state, attemptHeld: true });
      let released = false;

      return () => {
        if (released) {
          return;
        }

        released = true;
        holds -= 1;
        notify({ ...state, attemptHeld: holds > 0 });
      };
    },
    /**
     * Another view says the stopped agent attempt cannot be continued now, with a short reason the
     * Composer shows: no new message continues it until every block is released (each release acts
     * once). A kept request is still retried: it was sent before.
     */
    blockAttempt: (reason: string) => {
      const token = Symbol('block');
      blocks.set(token, reason);
      notify({ ...state, attemptBlocked: reason });

      return () => {
        if (!blocks.delete(token)) {
          return;
        }

        const next: FeedState = { ...state };
        const latest = [...blocks.values()].at(-1);
        if (latest === undefined) {
          delete next.attemptBlocked;
        } else {
          next.attemptBlocked = latest;
        }

        notify(next);
      };
    },
    /**
     * Another view says the stopped agent attempt waits for the owner's answer: until every such
     * view releases it (each release acts once), the Composer asks for the answer.
     */
    expectAnswer: () => {
      const token = Symbol('answer');
      answersExpected.add(token);
      notify({ ...state, answerExpected: true });

      return () => {
        if (answersExpected.delete(token)) {
          notify({ ...state, answerExpected: answersExpected.size > 0 });
        }
      };
    },
    /** Another view had the refusal of the last Send checked again, or the agent went on. */
    dismissSendRefusal: () => {
      if (state.sendRefusal) {
        notify({ ...state, commandError: false });
      }
    },
    disconnect() {
      generation++;
      controller?.abort();
    },
    setDraft(draft: string) {
      save(':draft', sendingDraft === undefined ? draft : withSent(sendingDraft, draft));
      notify({ ...state, draft });
    },
    /** Selects the next Turn's model/effort override; absent values inherit the Session's current pair. */
    setModel(modelId: string | undefined, effort: string | undefined) {
      const next: FeedState = { ...state };
      if (modelId) {
        next.modelOverride = modelId;
      } else {
        delete next.modelOverride;
      }

      if (effort) {
        next.effortOverride = effort;
      } else {
        delete next.effortOverride;
      }

      notify(next);
    },
    /** Selects the next Turn's work mode; `undefined` inherits the Session's current one. */
    async setWorkMode(workMode: FeedState['workModeOverride']) {
      const session = state.snapshot?.session;
      if (!session || !workMode || state.commandBusy || state.pending) {
        return;
      }

      if (session.mode === workMode.mode && session.providerModeId === workMode.providerModeId) {
        return;
      }

      notify({ ...state, commandBusy: true, commandError: false });
      try {
        const input: SelectSessionMode = {
          requestId: newId(),
          mode: workMode.mode,
          providerModeId: workMode.providerModeId,
        };
        const result = await api.selectMode(sessionId, input);
        if (state.snapshot?.session.sessionId === session.sessionId) {
          notify({
            ...state,
            snapshot: {
              ...state.snapshot,
              session: result.session,
            },
            commandBusy: false,
            commandError: false,
          });
        }
      } catch {
        notify({ ...state, commandBusy: false, commandError: true });
      }
    },
    /**
     * The explicit way out of a retained Turn record (unreadable or unconfirmed; it may already have
     * been applied). Resolves whether the record is gone and a new command may be sent.
     */
    discardPending() {
      if (state.commandBusy) {
        return false;
      }

      if (retention === 'unavailable') {
        try {
          const existing = storage?.getItem(key + ':pending');
          if (existing === undefined) {
            return false;
          }

          if (existing !== null) {
            const expected = state.pending ? JSON.stringify(state.pending) : undefined;
            if (expected === undefined || existing !== expected || !releaseRetained(expected)) {
              return false;
            }
          }

          retention = 'ready';
        } catch {
          return false;
        }
      }

      if (retention === 'unreadable') {
        if (!releaseRetained()) {
          return false;
        }

        retention = 'ready';
        notify({ ...state, pendingUnreadable: false, commandError: false });

        return true;
      }

      const request = state.pending;
      if (!request) {
        return true;
      }

      if (!releaseRetained(JSON.stringify(request))) {
        return false;
      }

      sentSince = undefined;
      const draft = state.draft || (parseAnswerMessage(request.message) ? '' : request.message);
      if (!state.draft && draft) {
        save(':draft', draft);
      }

      const next: FeedState = { ...state, draft, commandError: false };
      delete next.pending;
      notify(next);

      return true;
    },
    setAway(away: boolean) {
      if (state.away !== away) {
        notify({ ...state, away });
      }
    },
    send,
    checkUnconfirmed,
    recheckProvider,
    async older() {
      const before = state.snapshot?.history.before;
      if (!before || state.historyBusy) {
        return;
      }

      const token = generation;
      notify({ ...state, historyBusy: true, historyError: false });
      try {
        const page = await api.history(sessionId, before, controller?.signal);
        if (token !== generation || !state.snapshot) {
          return;
        }

        const snapshot = prependHistory(state.snapshot, page);
        const trimmed = snapshot.entries.length > conversationWindow;
        if (trimmed) {
          snapshot.entries = snapshot.entries.slice(0, conversationWindow);
        }

        // Trimming pushes the newest entries out of the window: it no longer reaches the live end.
        notify({ ...state, snapshot, historyBusy: false, detached: state.detached || trimmed });
      } catch {
        if (token === generation) {
          notify({ ...state, historyBusy: false, historyError: true });
        }
      }
    },
    latest() {
      // The window on screen stays until the next snapshot replaces it (no flash of a loading or
      // "ready" screen).
      replaceOnNextSnapshot = true;
      state = {
        ...state,
        away: false,
        detached: false,
        hasNew: false,
        historyError: false,
        historyBusy: false,
      };

      return this.connect();
    },
    async cancel() {
      const turnId = state.snapshot?.activeTurn?.turnId;
      if (!turnId || state.commandBusy) {
        return;
      }

      notify({ ...state, commandBusy: true, commandError: false });
      try {
        await api.cancel(sessionId, turnId, newId());
        notify({ ...state, commandBusy: false });
      } catch {
        notify({ ...state, commandBusy: false, commandError: true });
      }
    },
    interactionDraft(interactionId: string): InteractionDraft {
      const raw = read(INTERACTION_DRAFT_SUFFIX);
      if (!raw) {
        return EMPTY_INTERACTION_DRAFT;
      }

      try {
        const parsed = JSON.parse(raw) as {
          interactionId?: unknown;
          activeIndex?: unknown;
          additionalAnswers?: unknown;
        };
        if (parsed.interactionId !== interactionId) {
          return EMPTY_INTERACTION_DRAFT;
        }

        const rest = Array.isArray(parsed.additionalAnswers)
          ? parsed.additionalAnswers.slice(0, 3).map(readStoredAnswer)
          : [];
        const index = parsed.activeIndex;

        return {
          ...readStoredAnswer(parsed),
          ...(rest.length
            ? {
                additionalAnswers: rest,
                activeIndex:
                  typeof index === 'number' &&
                  Number.isInteger(index) &&
                  index >= 0 &&
                  index <= rest.length
                    ? index
                    : 0,
              }
            : {}),
        };
      } catch {
        return EMPTY_INTERACTION_DRAFT;
      }
    },
    setInteractionDraft(interactionId: string, draft: InteractionDraft) {
      if (
        !draft.activeIndex &&
        [draft, ...(draft.additionalAnswers ?? [])].every(
          (item) => item.optionIds.length === 0 && !item.text,
        )
      ) {
        save(INTERACTION_DRAFT_SUFFIX, '');
      } else {
        save(INTERACTION_DRAFT_SUFFIX, JSON.stringify({ interactionId, ...draft }));
      }
    },
    /**
     * Answers an interaction. One request id per `{interactionId, answer}`: a retry after a lost
     * acknowledgement reuses it, a changed answer is a new request.
     */
    async respond(interactionId: string, answer: RespondAnswer) {
      if (state.commandBusy) {
        return;
      }

      if (respondFor !== interactionId) {
        respondFor = interactionId;
        respondAttempt.current = null;
      }

      notify({ ...state, commandBusy: true, respondError: false });
      try {
        await sendRetained(
          respondAttempt,
          answer as Omit<RespondInteraction, 'requestId'>,
          (input) => api.respond(sessionId, interactionId, input),
          'requestId',
          (error) => !writeOutcomeUnknown(error),
        );
        // A reopened feed can already own a different draft by the time the HTTP reply arrives.
        clearDraftIf((id) => id === interactionId);
        notify({ ...state, commandBusy: false, respondError: false });
      } catch (error) {
        const archived = sessionErrorCode(error) === 'SESSION_ARCHIVED';
        notify({
          ...state,
          commandBusy: false,
          respondError: !archived,
          archivedRefusal: archived || state.archivedRefusal,
        });
      }
    },
    /**
     * Asks the Runtime to settle the active Turn whose outcome is unknown. Live state still comes
     * from the stream: the result is returned only so the caller can tell the user that this
     * request settled it (`reconciled`), never applied here.
     */
    async reconcile(): Promise<ReconcileTurnResult | undefined> {
      const turn = state.snapshot?.activeTurn;
      const busy =
        state.reconcile?.turnId === turn?.turnId &&
        (state.reconcile?.status === 'pending' || state.reconcile?.status === 'settled');
      if (turn?.state !== 'unknown' || busy) {
        return undefined;
      }

      const turnId = turn.turnId;
      if (reconcileAttempt?.turnId !== turnId) {
        reconcileAttempt = { turnId, requestId: newId() };
      }

      const attempt = reconcileAttempt;
      const token = ++reconcileToken;
      const settle = (next: ReconcileState) => {
        // A newer check owns the state now.
        if (token === reconcileToken) {
          notify({ ...state, reconcile: next });
        }
      };

      settle({ turnId, status: 'pending' });
      try {
        const result = await api.reconcile(sessionId, turnId, attempt.requestId);
        if (reconcileAttempt === attempt) {
          reconcileAttempt = undefined;
        }

        // Settled: the Turn's new state arrives on the stream; nothing to press until then.
        settle({ turnId, status: 'settled' });

        return result;
      } catch (error) {
        const noEvidence = sessionErrorCode(error) === 'SESSION_RECOVERY_REQUIRED';
        // Only a lost answer keeps the request id; "no evidence yet" and any other definite answer
        // make the next press a new request.
        if ((noEvidence || !writeOutcomeUnknown(error)) && reconcileAttempt === attempt) {
          reconcileAttempt = undefined;
        }

        settle(
          noEvidence
            ? { turnId, status: 'noEvidence' }
            : writeOutcomeUnknown(error)
              ? { turnId, status: 'unconfirmed' }
              : {
                  turnId,
                  status: 'refused',
                  ...(isApiError(error) ? { errorKind: error.kind } : {}),
                },
        );

        return undefined;
      }
    },
  };
}

export type SessionFeed = ReturnType<typeof createSessionFeed>;
