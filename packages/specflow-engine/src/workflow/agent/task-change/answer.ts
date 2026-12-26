import { activeAttempt } from '@nevo/workflow';
import { TASK_MAIN_DOCUMENT } from '@nevo/specflow-contracts/documents';

import { sha256Hex } from '../../../hash';
import { SpecificationBusyError, WorkflowError } from '../../errors';
import { assertOwner } from '../../operations/actors';
import { isoNow, loadSubject } from '../../operations/loaded-execution';
import { agentAttemptBindingOf, type OwnerActor, type WorkflowSubject } from '../../state/model';
import type { WorkflowStore } from '../../state/store';
import type { AgentAttemptDependencies } from '../dependencies';
import { assertNotInterrupted } from '../interruption/lock-out';
import {
  isAttemptResolved,
  uuidOf,
  type AgentAttemptJournal,
  type AgentOwnerMessage,
  type AgentTaskChangeRecord,
} from '../journal/model';
import { currentTurnClaim } from '../owner/claim';
import type { AgentTaskChange } from '../../operations/actions';
import { taskChangeOf } from './model';
import { taskTextRevision } from './propose';

export interface AnswerTaskChangeInput {
  readonly subject: WorkflowSubject;
  readonly attemptId: string;
  readonly proposalId: string;
  readonly answer: 'allow' | 'deny';
  readonly actor: OwnerActor;
  /** The running Turn the answer is about to be written into (`recordAgentOwnerMessage`). */
  readonly live?: { readonly invocationId: string };
}

export interface AnswerTaskChangeResult {
  readonly change: AgentTaskChange;
  /** What tells the agent the answer: an owner message of the attempt, recorded with it. */
  readonly message: AgentOwnerMessage;
  /** False: the same answer was recorded already (a retry); nothing was written. */
  readonly created: boolean;
}

const MESSAGES = {
  allowed:
    'The owner allowed your change of task.md. SpecFlow wrote exactly the text you proposed. Go on with your step by the new text.',
  denied:
    'The owner denied your change of task.md. It stays as it is: go on with your step by the present text, and do not propose the same change again.',
  outdated:
    'Your change of task.md was not written: the text had changed after you proposed it. Read task.md again, and propose the change again if it is still needed.',
} as const;

function mismatch(message: string): never {
  throw new WorkflowError('WORKFLOW_ATTEMPT_MISMATCH', message);
}

/**
 * The owner's answer to the Task change the agent proposed (ADR 0026 D24), in one section: allowed,
 * it writes exactly the proposed text over exactly the text it was proposed for, as the work of the
 * agent's Turn, so the attempt commit takes it; the answer and the message that tells the agent are
 * recorded together. A text that changed meanwhile is never overwritten: the change is `outdated`.
 * Only a person answers. The agent's own right to `task.md` does not change.
 */
export function answerTaskChange(
  dependencies: AgentAttemptDependencies,
  request: AnswerTaskChangeInput,
): Promise<AnswerTaskChangeResult> {
  const { workflow } = dependencies;
  const { subject, proposalId, answer } = request;
  const operation = workflow.operation ?? ((work) => work());

  return operation(() =>
    workflow.serialize(async () => {
      assertOwner(request.actor, 'answers a proposed change of a Task');
      const journal = await dependencies.journal.read(request.attemptId);
      const record = journal?.taskChanges?.find((change) => change.proposalId === proposalId);
      if (
        !journal ||
        !record ||
        subject.kind !== 'task' ||
        journal.subject.kind !== 'task' ||
        journal.subject.specId !== subject.specId ||
        journal.subject.taskId !== subject.taskId
      ) {
        throw new WorkflowError(
          'WORKFLOW_SUBJECT_NOT_FOUND',
          'The agent of this Task proposed no such change.',
        );
      }

      if (record.state !== 'open') {
        return recordedAnswer(journal, record, answer);
      }

      await assertAnswerable(dependencies, journal, subject);
      await finishPendingWrite(dependencies, journal, subject);
      const state =
        answer === 'deny'
          ? await denied(dependencies, record, subject)
          : (await written(dependencies, journal, record, subject))
            ? 'allowed'
            : 'outdated';
      const at = isoNow(workflow);
      const current = journal.turns.at(-1)!;
      const live =
        request.live?.invocationId === current.invocationId && current.finalizedAt === undefined;
      const message: AgentOwnerMessage = {
        messageId: uuidOf(`agent-task-change-answer:${proposalId}`),
        text: MESSAGES[state],
        sentAt: at,
        state: live ? 'sent' : 'queued',
        ...(live ? { invocationId: current.invocationId } : {}),
      };
      const answered: AgentTaskChangeRecord = {
        ...record,
        state,
        closedAt: at,
        actor: request.actor,
        messageId: message.messageId,
      };
      const next: AgentAttemptJournal = {
        ...journal,
        taskChanges: journal.taskChanges!.map((change) => (change === record ? answered : change)),
        ownerMessages: [...(journal.ownerMessages ?? []), message],
      };
      await dependencies.journal.publish(next);

      return { change: taskChangeOf(next, answered), message, created: true };
    }),
  );
}

/** The answer given before, when it is the same one; any other state is no longer the owner's to answer. */
function recordedAnswer(
  journal: AgentAttemptJournal,
  record: AgentTaskChangeRecord,
  answer: AnswerTaskChangeInput['answer'],
): AnswerTaskChangeResult {
  const message = journal.ownerMessages?.find((entry) => entry.messageId === record.messageId);
  const same = answer === 'deny' ? ['denied'] : ['allowed', 'outdated'];
  if (message === undefined || !same.includes(record.state)) {
    throw new WorkflowError(
      'WORKFLOW_STATE_CONFLICT',
      record.state === 'replaced'
        ? 'The agent proposed another change meanwhile; look at that one.'
        : record.state === 'closed'
          ? "The agent's attempt ended before you answered; its proposal is a note now."
          : 'This change was answered already.',
    );
  }

  return { change: taskChangeOf(journal, record), message, created: false };
}

/** The attempt still is the Task's active one, and neither its agent nor the owner ended it. */
async function assertAnswerable(
  { workflow }: AgentAttemptDependencies,
  journal: AgentAttemptJournal,
  subject: WorkflowSubject,
): Promise<void> {
  assertNotInterrupted(journal);
  if (isAttemptResolved(journal) || journal.returnRequest?.state === 'requested') {
    mismatch('The agent attempt ended before your answer; nothing was written.');
  }

  if (journal.proposal?.state === 'pending') {
    mismatch('The agent finished its step before your answer; nothing was written.');
  }

  const snapshot = await workflow.store.read(subject.specId);
  const { run } = loadSubject(workflow.catalogue, snapshot, subject);
  if (
    run.position.state !== 'active' ||
    agentAttemptBindingOf(activeAttempt(run))?.attemptId !== journal.operationId
  ) {
    mismatch('The agent attempt is not the active one any more; nothing was written.');
  }
}

/** The store the answer writes with, as the work of the agent's Turn; none while its process is unknown. */
async function answerStore(
  dependencies: AgentAttemptDependencies,
  journal: AgentAttemptJournal,
): Promise<WorkflowStore> {
  const { turn, phase } = await currentTurnClaim(dependencies, journal);
  if (phase === 'unknown') {
    const sessionId = journal.actor.details.sessionId ?? '';

    throw new SpecificationBusyError(
      "SpecFlow cannot tell whether the agent's process is still running; check its outcome before you answer.",
      { cause: 'agent-turn-unknown', sessionId },
      { operationId: turn.invocationId, sessionId },
    );
  }

  return phase === 'dispatched'
    ? dependencies.finalize.store({ operationId: turn.invocationId, form: 'turn' })
    : dependencies.attributedStore(turn.invocationId);
}

/** A change of the store a stop left unfinished may be this one, allowed: finished before anything is judged. */
async function finishPendingWrite(
  dependencies: AgentAttemptDependencies,
  journal: AgentAttemptJournal,
  { specId }: WorkflowSubject,
): Promise<void> {
  if (await dependencies.workflow.holds.pendingExecutionChange(specId)) {
    await (await answerStore(dependencies, journal)).apply(specId, {});
  }
}

/** A text that is in `task.md` already (an Allow a stop cut short wrote it) cannot be denied any more. */
async function denied(
  { workflow }: AgentAttemptDependencies,
  record: AgentTaskChangeRecord,
  { specId, taskId }: Extract<WorkflowSubject, { kind: 'task' }>,
): Promise<'denied'> {
  if ((await taskTextRevision(workflow, specId, taskId)) === sha256Hex(record.after)) {
    throw new WorkflowError(
      'WORKFLOW_STATE_CONFLICT',
      'The proposed text was written to task.md already, so it cannot be denied any more. Allow it, so the agent goes on, and change the text yourself if you do not want it.',
    );
  }

  return 'denied';
}

/**
 * Writes the proposed text; `false`, with nothing written, when `task.md` is another text by now.
 * One that is the proposed text already was written by this answer before a crash.
 */
async function written(
  dependencies: AgentAttemptDependencies,
  journal: AgentAttemptJournal,
  record: AgentTaskChangeRecord,
  subject: Extract<WorkflowSubject, { kind: 'task' }>,
): Promise<boolean> {
  const { specId, taskId } = subject;
  const store = await answerStore(dependencies, journal);
  const revision = await taskTextRevision(dependencies.workflow, specId, taskId);
  if (revision === sha256Hex(record.after)) {
    return true;
  }

  if (revision !== record.baseRevision) {
    return false;
  }

  await store.apply(specId, {
    documents: [
      {
        taskId,
        path: TASK_MAIN_DOCUMENT.path,
        text: record.after,
        expected: record.baseRevision,
      },
    ],
    summary: `change the text of Task ${taskId} as the owner allowed`,
    operationId: uuidOf(`agent-task-change:${record.proposalId}`),
  });

  return true;
}
