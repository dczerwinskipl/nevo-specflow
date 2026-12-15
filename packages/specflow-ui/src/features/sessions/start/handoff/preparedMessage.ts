import type { Message } from '../../../../i18n/message';

/**
 * A first message prepared for a Specification's next New Session by another screen (a decision
 * request's "Carry out in a session"): what the start form says the Session is for (`purpose`) and
 * the message its Composer holds once the Session opens (`message`), which the owner reviews and
 * sends. Plain data in the reader's words (translated where shown); kept for this page load only and
 * taken once, by the start screen of that Specification.
 */
export interface PreparedSessionMessage {
  readonly purpose: Message;
  readonly message: Message;
}

const prepared = new Map<string, PreparedSessionMessage>();

/** Prepares the first message of the Specification's next New Session (replacing an earlier one). */
export function prepareSessionMessage(specId: string, message: PreparedSessionMessage): void {
  prepared.set(specId, message);
}

/** Takes the message prepared for the Specification's New Session, if any (once). */
export function takePreparedSessionMessage(specId: string): PreparedSessionMessage | undefined {
  const message = prepared.get(specId);
  prepared.delete(specId);

  return message;
}
