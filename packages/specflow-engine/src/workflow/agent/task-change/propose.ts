import {
  AGENT_TASK_CHANGE_MAX_BYTES,
  AGENT_TASK_CHANGE_REASON_MAX_LENGTH,
  AGENT_TASK_CHANGES_MAX,
  TASK_MAIN_DOCUMENT,
} from '@nevo/specflow-contracts/documents';

import { sha256Hex } from '../../../hash';
import { WorkflowError } from '../../errors';
import { isoNow, type WorkflowDependencies } from '../../operations/loaded-execution';
import type { AgentAttemptDependencies } from '../dependencies';
import type { AgentTaskChangeRecord } from '../journal/model';
import {
  assertCurrentTurn,
  assertOwnerHasNotEnded,
  type AgentTurnIdentity,
} from '../proposal/propose';

export interface ProposeTaskChangeInput {
  readonly turn: AgentTurnIdentity;
  /** The request's id (the broker's operation id): the same request again is the same proposal. */
  readonly proposalId: string;
  readonly taskId: string;
  /** The whole new text of `task.md`. */
  readonly content: string;
  /** The revision of `task.md` the agent read. */
  readonly expectedRevision: string;
  readonly reason: string;
}

export interface ProposeTaskChangeResult {
  /** `replaced`: it took the place of the attempt's earlier proposal that was still open. */
  readonly kind: 'recorded' | 'replaced' | 'replayed';
  readonly proposalId: string;
}

function invalid(message: string): never {
  throw new WorkflowError('WORKFLOW_INPUT_INVALID', message);
}

/** The revision of the Task's `task.md` as it is now; `undefined` when it has none. */
export async function taskTextRevision(
  { references }: Pick<WorkflowDependencies, 'references'>,
  specId: string,
  taskId: string,
): Promise<string | undefined> {
  const files = await references.taskDocumentRevisions(specId, taskId);

  return files.find((file) => file.path === TASK_MAIN_DOCUMENT.path)?.revision ?? undefined;
}

/**
 * Records a change of the attempt's own `task.md` for the owner to allow or deny (ADR 0026 D24): a
 * journal write only, by the attempt's running Turn. The text it was read at must still be there, so
 * the owner is never asked about a change of another text. A new proposal replaces the open one.
 */
export async function proposeTaskChange(
  dependencies: AgentAttemptDependencies,
  request: ProposeTaskChangeInput,
): Promise<ProposeTaskChangeResult> {
  const { turn, proposalId, taskId, content, expectedRevision } = request;
  const { workflow } = dependencies;
  const reason = request.reason.trim();
  if (reason.length === 0 || reason.length > AGENT_TASK_CHANGE_REASON_MAX_LENGTH) {
    invalid(
      `Say why the text has to change, in at most ${String(AGENT_TASK_CHANGE_REASON_MAX_LENGTH)} characters.`,
    );
  }

  if (content.trim().length === 0 || content.includes('\0')) {
    invalid('Give the whole new text of task.md.');
  }

  if (Buffer.byteLength(content, 'utf8') > AGENT_TASK_CHANGE_MAX_BYTES) {
    invalid(`The new text of task.md has at most ${String(AGENT_TASK_CHANGE_MAX_BYTES)} bytes.`);
  }

  const { subject } = turn;
  if (subject.kind !== 'task' || subject.taskId !== taskId) {
    throw new WorkflowError(
      'WORKFLOW_ATTEMPT_MISMATCH',
      'An agent proposes a change only of the Task its own attempt works on.',
    );
  }

  return workflow.serialize(async () => {
    const journal = await dependencies.journal.read(turn.attemptId);
    assertOwnerHasNotEnded(journal, turn);
    await dependencies
      .admission({ operationId: turn.invocationId, form: 'turn' })
      .admitWrite({ specId: subject.specId });
    assertCurrentTurn(journal, turn);
    const earlier = journal.taskChanges ?? [];
    if (earlier.some((change) => change.proposalId === proposalId)) {
      return { kind: 'replayed', proposalId };
    }

    if (earlier.length >= AGENT_TASK_CHANGES_MAX) {
      invalid(
        `An attempt proposes at most ${String(AGENT_TASK_CHANGES_MAX)} changes of its Task. Finish your step and say in the summary what is still wrong with the text.`,
      );
    }

    const before = await workflow.references.documentText?.(subject.specId, {
      kind: 'task-document',
      taskId,
      path: TASK_MAIN_DOCUMENT.path,
    });
    if (
      before === undefined ||
      sha256Hex(before) !== expectedRevision ||
      (await taskTextRevision(workflow, subject.specId, taskId)) !== expectedRevision
    ) {
      throw new WorkflowError(
        'WORKFLOW_STATE_CONFLICT',
        `task.md is not the text you read. Read it again (specs documents read ${subject.specId} task --task ${taskId}) and propose the change of that text.`,
      );
    }

    if (Buffer.byteLength(before, 'utf8') > AGENT_TASK_CHANGE_MAX_BYTES) {
      invalid(
        'task.md is too long to ask the owner about a change of it here; add a note instead.',
      );
    }

    if (before === content) {
      invalid('The new text of task.md is the one it already has.');
    }

    const at = isoNow(workflow);
    const change: AgentTaskChangeRecord = {
      proposalId,
      invocationId: turn.invocationId,
      reason,
      before,
      baseRevision: expectedRevision,
      after: content,
      proposedAt: at,
      state: 'open',
    };
    await dependencies.journal.publish({
      ...journal,
      taskChanges: [
        ...earlier.map((entry) =>
          entry.state === 'open' ? { ...entry, state: 'replaced' as const, closedAt: at } : entry,
        ),
        change,
      ],
    });

    return {
      kind: earlier.some((entry) => entry.state === 'open') ? 'replaced' : 'recorded',
      proposalId,
    };
  });
}
