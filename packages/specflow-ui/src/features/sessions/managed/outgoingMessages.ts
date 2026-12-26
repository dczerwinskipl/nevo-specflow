import {
  utf8Bytes,
  type ConversationEntry,
  type SessionSnapshot,
} from '@nevo/specflow-contracts/sessions';

/** Up to where the conversation was known; what comes later may be the copy of a sent message. */
export interface ConversationPoint {
  readonly ordinal: number;
  /** The messages to the agent attempt known by then: each keeps its id once it is delivered. */
  readonly messageIds: ReadonlySet<string>;
}

/** A request that may carry a message sent here: not an answer to a change of the agent's Task. */
export const isSentRequest = ({ kind, origin }: ConversationEntry): boolean =>
  kind === 'request' && origin?.kind !== 'specflow-task-change-answer';

/** A message sent here that the conversation shows until the Runtime's own copy of it arrives. */
export interface OutgoingMessage {
  /** As the conversation shows it; its id is the request's. */
  readonly entry: ConversationEntry;
  readonly toAttempt: boolean;
  /**
   * It waits for the working agent: as it was at the press of Send, then as the Runtime answered. A
   * message to a stopped agent makes it continue instead and never waits.
   */
  readonly queued: boolean;
  readonly since: ConversationPoint;
  /** The Turn that carries it, once the Runtime accepted it. */
  readonly turnId?: string;
}

export function outgoingMessage(
  request: { readonly requestId: string; readonly message: string; readonly agentAttempt?: object },
  since: ConversationPoint,
  working: boolean,
): OutgoingMessage {
  return {
    entry: {
      id: request.requestId,
      ordinal: since.ordinal + 1,
      revision: 0,
      turnId: '',
      kind: 'request',
      text: { text: request.message, complete: true },
      createdAt: new Date().toISOString(),
    },
    toAttempt: !!request.agentAttempt,
    queued: !!request.agentAttempt && working,
    since,
  };
}

/** Whether `text`, which the Runtime cuts to a preview, is the whole `message`. */
function isTextOf(message: string, text: ConversationEntry['text']): boolean {
  return text.complete
    ? text.text === message
    : message.startsWith(text.text) && text.content.byteLength === utf8Bytes(message);
}

/**
 * Replaces each sent message by its copy once `snapshot` has it, in the conversation or among the
 * messages waiting for the agent attempt. The Runtime does not name the request of a copy: it is the
 * same text, or the Turn the Runtime answered with, after the point the message was sent at. A
 * message that made a stopped agent continue comes as the owner's note of that Turn's brief. One
 * copy replaces one message, the oldest first.
 */
export function withArrived<
  T extends { readonly snapshot?: SessionSnapshot; readonly outgoing: readonly OutgoingMessage[] },
>(state: T): T {
  const { snapshot } = state;
  if (!snapshot || state.outgoing.length === 0) {
    return state;
  }

  let outgoing = state.outgoing;
  const take = (id: string, isCopy: (message: OutgoingMessage) => boolean) => {
    const sent = outgoing.find((message) => !message.since.messageIds.has(id) && isCopy(message));
    if (sent) {
      outgoing = outgoing
        .filter((message) => message !== sent)
        .map((message) => ({
          ...message,
          since: { ...message.since, messageIds: new Set([...message.since.messageIds, id]) },
        }));
    }

    return sent;
  };

  const entries = snapshot.entries.map((entry) => {
    if (!isSentRequest(entry)) {
      return entry;
    }

    const { origin } = entry;
    if (origin?.kind === 'specflow-step-brief') {
      take(
        entry.id,
        (message) =>
          message.toAttempt &&
          ((entry.ordinal > message.since.ordinal &&
            origin.ownerNote === message.entry.text.text) ||
            (!message.queued && message.turnId === entry.turnId)),
      );

      return entry;
    }

    const sent = take(
      entry.id,
      (message) =>
        entry.ordinal > message.since.ordinal &&
        (isTextOf(message.entry.text.text, entry.text) ||
          (!message.toAttempt && message.turnId === entry.turnId)),
    );

    // A long message arrives as a preview: the whole text is already here, so it neither shrinks
    // nor is read again.
    return sent && !entry.text.complete && isTextOf(sent.entry.text.text, entry.text)
      ? {
          ...entry,
          text: { ...entry.text, text: sent.entry.text.text, complete: true as const },
        }
      : entry;
  });
  for (const { messageId, text } of snapshot.session.agentAttempt?.messages ?? []) {
    take(messageId, (message) => message.entry.text.text === text);
  }

  return outgoing === state.outgoing
    ? state
    : { ...state, snapshot: { ...snapshot, entries }, outgoing };
}

/** A sent message back in front of the text typed after it. */
export function withSent(message: string, typed: string): string {
  return typed ? `${message.trimEnd()}\n\n${typed}` : message;
}

/** The text typed after a sent message; text that does not start with it stays as it is. */
export function withoutSent(message: string, draft: string): string {
  const front = `${message.trimEnd()}\n\n`;

  return draft === message ? '' : draft.startsWith(front) ? draft.slice(front.length) : draft;
}
