import type { CommitInfo } from '@nevo/specflow-contracts/documents';
import {
  addAgentNote,
  assertAgentDraftTask,
  changeAgentNote,
  createTask,
  editTask,
  proposeAgentFinishWithDocuments,
  proposeTaskChange,
  removeTask,
  type AgentAttemptDependencies,
  type AgentNoteTurn,
  type AgentTurnIdentity,
  type WorkflowDependencies,
  type OwnedExecution,
} from '@nevo/specflow-engine';

import type { CapabilityBinding } from '../capability/registry';
import type { BrokerWorkflow } from './dispatch';
import { handedOverDocuments, type HandedOverArtifacts } from './handed-over';

/**
 * The broker's workflow writes of an agent attempt's Turn: Task drafts of its producing step (create,
 * edit, remove, and the check before a draft's documents are written) and its
 * finish proposal, through the same Engine use cases as the owner's; the agent notes of any write
 * Turn (ADR 0031: an attempt's or a Session's ad-hoc Turn's) and the draft Tasks an ad-hoc Turn
 * creates (ADR 0042), as the Turn's owned execution with the
 * Turn's agent (from the capability binding, never from the request).
 */
export function createEngineBrokerWorkflow(open: {
  /** The workflow operations whose writes the Turn's claim admits (`ownedExecution`). */
  workflow(owned: OwnedExecution): Promise<WorkflowDependencies>;
  attempts(): Promise<AgentAttemptDependencies>;
  /** The artifacts a finish may hand over; `undefined` when the Runtime has none. */
  artifacts(): HandedOverArtifacts | undefined;
  /** The text of a registered document of the Specification or Task, when it is there. */
  documentText?(
    specId: string,
    taskId: string | undefined,
    path: string,
  ): Promise<string | undefined>;
  /**
   * The commit state of an ad-hoc note's (or note change's) document operation (its id is the note
   * id, or the event id), or `undefined` when there is none (Git off, or its record is no longer kept).
   */
  noteCommit?(specId: string, noteId: string): Promise<CommitInfo | undefined>;
  /** The Turn asked the owner for a change of its Task: whoever shows its Session reads it again. */
  taskChangeProposed?(binding: CapabilityBinding): Promise<void> | undefined;
}): BrokerWorkflow {
  const attemptOf = (binding: CapabilityBinding) => {
    const attempt = binding.scope.attempt;
    if (attempt === undefined) {
      throw new Error('A workflow write needs the attempt scope.');
    }

    return attempt;
  };

  /** The attempt's Turn as the Engine's journal writes take it. */
  const attemptTurn = (binding: CapabilityBinding): AgentTurnIdentity => {
    const attempt = attemptOf(binding);

    return {
      attemptId: attempt.attemptId,
      invocationId: binding.invocationId,
      actor: binding.actor,
      subject:
        binding.scope.taskId !== undefined
          ? { kind: 'task', specId: binding.specId, taskId: binding.scope.taskId }
          : { kind: 'specification', specId: binding.specId },
      step: attempt.step,
      attempt: attempt.attempt,
    };
  };

  /** The Turn as the Engine's note use cases take it: its attempt, or (ad-hoc) only its Session. */
  const noteTurn = (binding: CapabilityBinding): AgentNoteTurn => {
    if (binding.scope.kind === 'ad-hoc') {
      return {
        kind: 'session',
        specId: binding.specId,
        sessionId: binding.sessionId,
        actor: binding.actor,
      };
    }

    return {
      attemptId: attemptOf(binding).attemptId,
      subject:
        binding.scope.taskId !== undefined
          ? { kind: 'task', specId: binding.specId, taskId: binding.scope.taskId }
          : { kind: 'specification', specId: binding.specId },
      sessionId: binding.sessionId,
      actor: binding.actor,
    };
  };

  const owned = (binding: CapabilityBinding): OwnedExecution => ({
    operationId: binding.invocationId,
    actor: binding.actor,
  });

  return {
    async createTask(binding, input) {
      const result = await createTask(await open.workflow(owned(binding)), {
        ...input,
        actor: binding.actor,
        ...(binding.scope.kind === 'ad-hoc'
          ? { agentSession: { sessionId: binding.sessionId } }
          : { agentAttempt: { attemptId: attemptOf(binding).attemptId } }),
      });

      return { taskId: result.task.taskId, revision: result.revision };
    },
    async editTask(binding, input) {
      const { attemptId } = attemptOf(binding);
      const result = await editTask(await open.workflow(owned(binding)), {
        ...input,
        actor: binding.actor,
        agentAttempt: { attemptId },
      });

      return { taskId: result.task.taskId, revision: result.revision };
    },
    async removeTask(binding, input) {
      const { attemptId } = attemptOf(binding);
      const result = await removeTask(await open.workflow(owned(binding)), {
        ...input,
        actor: binding.actor,
        agentAttempt: { attemptId },
      });

      return { taskId: result.subject.kind === 'task' ? result.subject.taskId : input.taskId };
    },
    async assertDraftTask(binding, specId, taskId) {
      const { attemptId } = attemptOf(binding);
      await assertAgentDraftTask(await open.workflow(owned(binding)), {
        specId,
        taskId,
        actor: binding.actor,
        agentAttempt: { attemptId },
      });
    },
    async proposeTaskChange(binding, proposalId, input) {
      const result = await proposeTaskChange(await open.attempts(), {
        ...input,
        turn: attemptTurn(binding),
        proposalId,
      });
      await open.taskChangeProposed?.(binding);

      return result;
    },
    async addNote(binding, noteId, input) {
      // The source is the binding's: the attempt's, or (an ad-hoc Turn) only its Session's.
      const adHoc = binding.scope.kind === 'ad-hoc';
      const result = await addAgentNote(await open.workflow(owned(binding)), {
        turn: noteTurn(binding),
        noteId,
        input,
      });
      // An ad-hoc note is committed by the commit policy, as a document write is: its commit state
      // is its document operation's (the note id). An attempt's note goes with its attempt commit.
      const commit = adHoc ? await open.noteCommit?.(binding.specId, result.note.id) : undefined;

      return { noteId: result.note.id, kind: result.kind, ...(commit ? { commit } : {}) };
    },
    async changeNote(binding, eventId, noteId, change) {
      // The author is the binding's, as for a note; committed the same way (ADR 0032).
      const result = await changeAgentNote(await open.workflow(owned(binding)), {
        by: noteTurn(binding),
        noteId,
        eventId,
        change,
      });
      const commit =
        binding.scope.kind === 'ad-hoc'
          ? await open.noteCommit?.(binding.specId, result.event.id)
          : undefined;

      return {
        noteId,
        eventId: result.event.id,
        kind: result.kind,
        state: result.entry.state,
        ...(commit ? { commit } : {}),
      };
    },
    async propose(binding, request) {
      const { step: _step, attempt: _attempt, changes, work, ...input } = request;
      // The Session is the capability's: the request names an artifact, never whose it is.
      const handedOver = await handedOverDocuments(
        open.artifacts(),
        binding.sessionId,
        input.artifacts ?? [],
        {
          toTask: binding.scope.taskId !== undefined,
          textAt: (path) =>
            open.documentText?.(binding.specId, binding.scope.taskId, path) ??
            Promise.resolve(undefined),
        },
      );
      const result = await proposeAgentFinishWithDocuments(await open.attempts(), {
        turn: attemptTurn(binding),
        input,
        ...(changes !== undefined ? { changes } : {}),
        ...(work !== undefined ? { work } : {}),
        documents: handedOver.map(({ document }) => document),
      });

      return {
        kind: result.kind,
        transition: result.proposal.transition,
        ...(result.escalates ? { escalates: true as const } : {}),
        ...(result.work !== undefined ? { work: { ...result.work } } : {}),
        changes: { ...result.changes, paths: [...result.changes.paths] },
        notices: result.notices.map((notice) => ({ ...notice, paths: [...notice.paths] })),
        ...(handedOver.length > 0
          ? {
              // In the order they were handed over.
              documents: result.documents.map((document, index) => ({
                ...document,
                artifact: handedOver[index]!.artifact,
              })),
            }
          : {}),
      };
    },
  };
}
