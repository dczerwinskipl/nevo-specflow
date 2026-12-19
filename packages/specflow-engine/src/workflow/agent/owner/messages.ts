import { AGENT_OWNER_NOTE_MAX_LENGTH } from '@nevo/specflow-contracts/documents';

import { WorkflowError } from '../../errors';
import { isoNow } from '../../operations/loaded-execution';
import type { WorkflowSubject } from '../../state/model';
import type { AgentAttemptDependencies } from '../dependencies';
import {
  AGENT_OWNER_MESSAGES_MAX,
  isAttemptResolved,
  type AgentWorkMode,
  type AgentAttemptJournal,
  type AgentOwnerMessage,
} from '../journal/model';
import { assertNotInterrupted } from '../interruption/lock-out';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export interface RecordAgentOwnerMessageInput {
  readonly subject: WorkflowSubject;
  readonly attemptId: string;
  /** A UUID the Runtime derives from the owner's request id: a retry names the same message. */
  readonly messageId: string;
  readonly text: string;
  readonly mode?: AgentWorkMode;
  readonly providerModeId?: string;
  /**
   * The attempt's running Turn the message is about to be written into: recorded `sent` to it when
   * it is still the attempt's current, unfinalized Turn, else `queued`.
   */
  readonly live?: { readonly invocationId: string };
}

export interface RecordAgentOwnerMessageResult {
  readonly message: AgentOwnerMessage;
  /** False: the same message was recorded already (a retry); nothing was written. */
  readonly created: boolean;
}

function closedAttempt(): never {
  throw new WorkflowError(
    'WORKFLOW_ATTEMPT_MISMATCH',
    'The agent attempt ended before your message reached the agent; nothing was sent.',
  );
}

function openJournal(
  journal: AgentAttemptJournal | undefined,
  subject: WorkflowSubject,
): AgentAttemptJournal {
  if (
    journal?.subject.specId !== subject.specId ||
    (journal.subject.kind === 'task' ? journal.subject.taskId : undefined) !==
      (subject.kind === 'task' ? subject.taskId : undefined)
  ) {
    throw new WorkflowError('WORKFLOW_ATTEMPT_MISMATCH', 'No agent attempt has this id.');
  }

  if (isAttemptResolved(journal)) {
    closedAttempt();
  }

  assertNotInterrupted(journal);

  return journal;
}

/**
 * Records an owner message to the agent of an open attempt (the Session's Composer), before it is
 * given to the agent, so a restart never loses it. Idempotent by `messageId`: the same message again
 * returns the recorded one; another text under the same id is refused. Refused once the attempt
 * ended (finished, returned or taken over). A journal write only: no step state, no claim admission
 * (it never changes what the attempt commits), inside the workflow's `serialize` section like every
 * other journal write.
 */
export function recordAgentOwnerMessage(
  dependencies: AgentAttemptDependencies,
  input: RecordAgentOwnerMessageInput,
): Promise<RecordAgentOwnerMessageResult> {
  const { workflow } = dependencies;
  if (!UUID.test(input.messageId)) {
    throw new WorkflowError('WORKFLOW_INPUT_INVALID', 'An owner message id is a UUID.');
  }

  if (!input.text.trim() || input.text.length > AGENT_OWNER_NOTE_MAX_LENGTH) {
    throw new WorkflowError(
      'WORKFLOW_INPUT_INVALID',
      `A message to the agent has 1 to ${String(AGENT_OWNER_NOTE_MAX_LENGTH)} characters.`,
    );
  }

  return workflow.serialize(async () => {
    const journal = await dependencies.journal.read(input.attemptId);
    const known = journal?.ownerMessages?.find((entry) => entry.messageId === input.messageId);
    if (known) {
      if (
        known.text !== input.text ||
        (input.mode !== undefined && known.mode !== input.mode) ||
        (input.providerModeId !== undefined && known.providerModeId !== input.providerModeId)
      ) {
        throw new WorkflowError(
          'WORKFLOW_STATE_CONFLICT',
          'This request id was used for another message.',
        );
      }

      return { message: known, created: false };
    }

    const open = openJournal(journal, input.subject);
    const messages = open.ownerMessages ?? [];
    if (messages.length >= AGENT_OWNER_MESSAGES_MAX) {
      throw new WorkflowError(
        'WORKFLOW_INPUT_INVALID',
        `An agent attempt takes at most ${String(AGENT_OWNER_MESSAGES_MAX)} messages; continue in a new attempt.`,
      );
    }

    const current = open.turns.at(-1)!;
    const live =
      input.live?.invocationId === current.invocationId && current.finalizedAt === undefined;
    const message: AgentOwnerMessage = {
      messageId: input.messageId,
      text: input.text,
      ...(input.mode !== undefined ? { mode: input.mode } : {}),
      ...(input.providerModeId !== undefined ? { providerModeId: input.providerModeId } : {}),
      sentAt: isoNow(workflow),
      state: live ? 'sent' : 'queued',
      ...(live ? { invocationId: current.invocationId } : {}),
    };
    await dependencies.journal.publish({ ...open, ownerMessages: [...messages, message] });

    return { message, created: true };
  });
}

export interface MarkAgentOwnerMessageInput {
  readonly attemptId: string;
  readonly messageId: string;
  /**
   * `delivered`: the provider acknowledged it in the Turn it was sent to (or the Session's transcript
   * shows it there); `queued`: the running Turn did not take it (it was ending), so the next Turn
   * carries it.
   */
  readonly state: 'delivered' | 'queued';
}

/**
 * Moves a `sent` message on: `delivered` once the provider acknowledged it, `queued` when its Turn
 * refused it. A message already in that state (a replay) or `delivered` already is left as it is.
 */
export function markAgentOwnerMessage(
  dependencies: AgentAttemptDependencies,
  input: MarkAgentOwnerMessageInput,
): Promise<AgentOwnerMessage | undefined> {
  const { workflow } = dependencies;

  return workflow.serialize(async () => {
    const journal = await dependencies.journal.read(input.attemptId);
    const messages = journal?.ownerMessages ?? [];
    const index = messages.findIndex((entry) => entry.messageId === input.messageId);
    const known = messages[index];
    if (!journal || known?.state !== 'sent') {
      return known;
    }

    const { invocationId: _notTaken, ...rest } = known;
    const next: AgentOwnerMessage =
      input.state === 'delivered'
        ? { ...known, state: 'delivered', deliveredAt: isoNow(workflow) }
        : { ...rest, state: 'queued' };
    await dependencies.journal.publish({
      ...journal,
      ownerMessages: messages.map((entry, at) => (at === index ? next : entry)),
    });

    return next;
  });
}

export interface RecordAgentContinueRefusalInput {
  readonly attemptId: string;
  readonly reason: string;
  readonly message: string;
}

/**
 * Records why the attempt did not continue by itself with its queued messages, for the Composer to
 * say beside them; an attempt that ended or has no queued message records nothing.
 */
export function recordAgentContinueRefusal(
  dependencies: AgentAttemptDependencies,
  input: RecordAgentContinueRefusalInput,
): Promise<void> {
  const { workflow } = dependencies;

  return workflow.serialize(async () => {
    const journal = await dependencies.journal.read(input.attemptId);
    if (!journal || isAttemptResolved(journal)) {
      return;
    }

    await dependencies.journal.publish({
      ...journal,
      continueRefusal: {
        reason: input.reason.slice(0, 100) || 'refused',
        message: input.message.slice(0, 4000) || 'The attempt cannot continue now.',
        at: isoNow(workflow),
      },
    });
  });
}
