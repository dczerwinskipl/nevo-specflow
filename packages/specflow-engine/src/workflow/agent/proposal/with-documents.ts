import { DocumentError } from '../../../specs/document-rules/errors';
import type { PutEntry } from '../../../specs/documents/changes/plan/request';
import type { OwnedExecution } from '../../../specs/durable';
import { WorkflowError } from '../../errors';
import type { GateDocument, GateScopeRef } from '../../gates/evaluate';
import type { WorkflowDependencies } from '../../operations/loaded-execution';
import type { AgentAttemptDependencies } from '../dependencies';
import {
  judgeAgentFinish,
  proposeAgentFinish,
  type ProposeAgentFinishInput,
  type ProposeAgentFinishResult,
} from './propose';

/** A document an agent hands over with its finish: its content, where it goes and comes from. */
export interface FinishDocument extends PutEntry {
  /** The entry of the finish's `artifacts` it stands for; the result records its path instead. */
  readonly reference: string;
}

/** One change of the documents of the finish's subject: every handed over document together. */
export interface FinishDocumentsChange {
  readonly scope: GateScopeRef;
  readonly documents: readonly PutEntry[];
  readonly ownedExecution: OwnedExecution;
}

/** The documents of a change that is planned and not written, as a gate would read them after it. */
export interface PlannedFinishDocuments {
  /** The folder the document paths are relative to, checkout-relative. */
  readonly directory: string;
  readonly documents: readonly (GateDocument & { readonly type: string })[];
}

/** A document the finish wrote; `path` is relative to the folder of the finish's subject. */
export interface WrittenFinishDocument {
  readonly path: string;
  readonly type: string;
  /** `unchanged`: the document had this content already, as after a finish whose answer was lost. */
  readonly outcome: 'created' | 'replaced' | 'unchanged';
}

/** The document writer as a finish uses it. */
export interface FinishDocumentsPort {
  /** Completes the document writes this Turn began and that stopped half way; usually there are none. */
  completeOpen(owned: OwnedExecution): Promise<void>;
  /** Refuses what the writer would refuse; writes nothing. */
  plan(change: FinishDocumentsChange): Promise<PlannedFinishDocuments>;
  /**
   * Writes them as one new operation, whatever their paths hold now; content that is there already
   * is not written again. A refusal says when it is certain that nothing was written.
   */
  write(change: FinishDocumentsChange): Promise<readonly WrittenFinishDocument[]>;
}

export interface ProposeAgentFinishWithDocumentsInput extends ProposeAgentFinishInput {
  readonly documents: readonly FinishDocument[];
}

export interface ProposeAgentFinishWithDocumentsResult extends ProposeAgentFinishResult {
  /** In the order they were given. */
  readonly documents: readonly WrittenFinishDocument[];
}

/**
 * An agent's finish that hands documents over ({@link proposeAgentFinish} otherwise). A finish that
 * is refused here writes nothing, so the documents are written only once everything else holds:
 *
 * 1. the documents are planned (their paths, types and the uncommitted work they would touch);
 * 2. the finish is judged with them in place, so a gate may be met by a document handed over;
 * 3. they are written, as one document change of the Turn;
 * 4. the proposal is recorded, judged again on what is on disk; the one already recorded stays when
 *    it is the same (the result names paths, not what is in them).
 *
 * Every finish compares its documents with what is on disk now and writes the difference. A repeat
 * after a lost answer therefore changes nothing, and an earlier version handed over again comes back.
 * No finish is recognised by an id: the same request may have to write again, as after v1, v2, v1.
 *
 * The documents are uncommitted work of the attempt from step 3 on, as every document an agent
 * writes: they stay when the proposal is refused later or the owner sends the step back.
 */
export async function proposeAgentFinishWithDocuments(
  dependencies: AgentAttemptDependencies,
  request: ProposeAgentFinishWithDocumentsInput,
): Promise<ProposeAgentFinishWithDocumentsResult> {
  const { documents, ...finish } = request;
  if (documents.length === 0) {
    return { ...(await proposeAgentFinish(dependencies, finish)), documents: [] };
  }

  const port = dependencies.finishDocuments;
  const { turn, input } = finish;
  const change: FinishDocumentsChange = {
    scope: turn.subject,
    documents: documents.map(({ reference: _reference, ...entry }) => entry),
    ownedExecution: { operationId: turn.invocationId, actor: turn.actor },
  };
  await port.completeOpen(change.ownedExecution);
  const judged = await nothingWritten(async () => {
    const planned = await port.plan(change);
    const paths = new Map(
      documents.map((entry) => [entry.reference, `${planned.directory}/${entry.path}`]),
    );
    const resolved: ProposeAgentFinishInput = {
      ...finish,
      input: {
        ...input,
        ...(input.artifacts !== undefined
          ? { artifacts: input.artifacts.map((entry) => paths.get(entry) ?? entry) }
          : {}),
      },
    };
    await judgeAgentFinish(
      { ...dependencies, workflow: withPlanned(dependencies.workflow, change.scope, planned) },
      resolved,
    );

    return resolved;
  });
  const written = await port.write(change);

  return { ...(await proposeAgentFinish(dependencies, judged)), documents: written };
}

/** The workflow operations as if the planned documents of `scope` were written. */
function withPlanned(
  workflow: WorkflowDependencies,
  scope: GateScopeRef,
  { documents }: PlannedFinishDocuments,
): WorkflowDependencies {
  const { references } = workflow;

  return {
    ...workflow,
    references: {
      ...references,
      async documentsOfType(of, documentType) {
        const present = await references.documentsOfType(of, documentType);
        if (!sameScope(of, scope)) {
          return present;
        }

        const planned = documents
          .filter((document) => document.type === documentType)
          .map(({ type: _type, ...document }): GateDocument => document);
        const byId = new Map(planned.map((document) => [document.id, document]));
        const known = new Set(present.map((document) => document.id));

        // Registry order: a replaced document keeps its place, a new one comes last.
        return [
          ...present.map((document) => byId.get(document.id) ?? document),
          ...planned.filter((document) => !known.has(document.id)),
        ];
      },
    },
  };
}

function sameScope(one: GateScopeRef, other: GateScopeRef): boolean {
  return (
    one.specId === other.specId &&
    (one.kind === 'task' ? one.taskId : undefined) ===
      (other.kind === 'task' ? other.taskId : undefined)
  );
}

/** Says in a refusal of `judge` that nothing was written: the agent may correct and finish again. */
async function nothingWritten<T>(judge: () => Promise<T>): Promise<T> {
  try {
    return await judge();
  } catch (error) {
    throw withNothingWritten(error);
  }
}

/** The same refusal, saying that nothing was written; any other error is returned as it is. */
export function withNothingWritten(error: unknown): unknown {
  if (error instanceof DocumentError || error instanceof WorkflowError) {
    error.message = `${error.message} Nothing was written.`;
  }

  return error;
}
