import { TASK_MAIN_DOCUMENT } from '../../tasks/resource/model';
import type { DocumentGate } from '../definitions/model';
import { WorkflowError } from '../errors';
import type { WorkflowSubject } from '../state/model';
import {
  evaluateDocumentGate,
  evaluateDraftsGate,
  gateScope,
  type GateDocument,
  type GateScopeRef,
  type GateStatus,
} from './evaluate';

/**
 * What a gate reads: the registered documents of a type in the Specification or one of its Tasks
 * (their document registries), with each file's text. Production reads them through the Documents
 * capability (`readRegisteredDocumentsOfType`), never through the execution store.
 */
export interface GateDocuments {
  documentsOfType(scope: GateScopeRef, documentType: string): Promise<readonly GateDocument[]>;
}

/**
 * The draft Tasks a `drafts` gate judges (`./drafts.ts`), in the state the check is about: for a
 * finish, the state after its own Task changes; for an inspection, the state now.
 */
export interface GateDrafts {
  /** The Tasks the step owns as drafts in that state (`ownsDraft`), in id order, with their titles. */
  readonly tasks: readonly { readonly taskId: string; readonly title: string }[];
  /** The registered documents of a type of one of them, as that state has them. */
  documentsOfType(taskId: string, documentType: string): Promise<readonly GateDocument[]>;
}

/**
 * The statuses of a step's gates for a subject, in declared order; reads only. A `drafts` gate
 * (only an exit gate of a step that produces Tasks) needs `drafts`; without it, it is a defect.
 */
export async function evaluateGates(
  documents: GateDocuments,
  subject: WorkflowSubject,
  gates: readonly DocumentGate[],
  drafts?: GateDrafts,
): Promise<GateStatus[]> {
  const statuses: GateStatus[] = [];
  for (const gate of gates) {
    if (gate.scope === 'drafts') {
      if (drafts === undefined) {
        throw new WorkflowError(
          'WORKFLOW_STATE_CORRUPT',
          `The gate "${gate.id}" looks at drafts, but the step does not produce Tasks.`,
        );
      }

      const judged = [];
      for (const { taskId, title } of drafts.tasks) {
        judged.push({
          taskId,
          title,
          documents: await drafts.documentsOfType(taskId, gate.documentType),
        });
      }

      statuses.push(evaluateDraftsGate(gate, subject.specId, judged));
      continue;
    }

    const scope = gateScope(subject, gate);
    statuses.push(
      evaluateDocumentGate(gate, scope, await documents.documentsOfType(scope, gate.documentType)),
    );
  }

  return statuses;
}

/** The text ending with a full stop. */
const sentence = (text: string): string => (text.endsWith('.') ? text : `${text}.`);

/** A failing draft's document as a refusal names it: `task.md` for a Task's scope. */
function draftDocumentName(documentId: string | undefined, documentType: string): string {
  return documentId === TASK_MAIN_DOCUMENT.id
    ? TASK_MAIN_DOCUMENT.path
    : documentId !== undefined
      ? `document "${documentId}"`
      : `a "${documentType}" document`;
}

/**
 * How one unsatisfied gate reads in a refusal. A `drafts` gate names each failing Task and its
 * document, and says how to fix it: write the content, or accept the initial content as it is.
 */
function refusalText(gate: GateStatus): string {
  if (gate.drafts === undefined) {
    return `${gate.label} (${gate.reason ?? 'unsatisfied'})`;
  }

  const tasks = gate.drafts
    .map(
      (draft) =>
        `Task ${draft.taskId} "${draft.title}" (${draftDocumentName(draft.documentId, gate.documentType)}: ${draft.reason})`,
    )
    .join(', ');
  const specId = gate.scope.specId;
  const initial = gate.drafts.some((draft) => draft.reason === 'content-baseline')
    ? ` A document at its initial content is written (\`specs documents save ${specId} <document-id> --task <task-id> --expected-revision <revision> --content-file <file>\`, or a draft created with \`tasks create ${specId} ... --content-file <file>\`) or its initial content accepted as it is (\`specs documents accept-initial ${specId} <document-id> --task <task-id> --expected-revision <revision>\`); the revision is the document's in \`specs documents list ${specId} --task <task-id>\`. Then finish again.`
    : '';

  return `${gate.label}: not yet for ${tasks}.${initial}`;
}

/** `WORKFLOW_GATE_UNSATISFIED`: the start or finish is refused before anything is written. */
export class GateUnsatisfiedError extends WorkflowError {
  /** Whether the step's entry gates refused a start or its exit gates a finish. */
  readonly phase: 'entry' | 'exit';
  /** The step's id and, for display, its title. */
  readonly step: string;
  readonly stepTitle: string;
  /** Every unsatisfied gate, in declared order. */
  readonly gates: readonly GateStatus[];

  constructor(phase: 'entry' | 'exit', step: GateStep, gates: readonly GateStatus[]) {
    super(
      'WORKFLOW_GATE_UNSATISFIED',
      sentence(
        `The step "${step.title}" cannot ${phase === 'entry' ? 'start' : 'finish'} yet: ${gates
          .map(refusalText)
          .join('; ')}`,
      ),
    );
    this.phase = phase;
    this.step = step.id;
    this.stepTitle = step.title;
    this.gates = gates;
  }
}

/** The step whose gates are checked. */
export interface GateStep {
  readonly id: string;
  readonly title: string;
}

/** Refuse with {@link GateUnsatisfiedError} when a gate is unsatisfied. */
export async function assertGatesSatisfied(
  documents: GateDocuments,
  subject: WorkflowSubject,
  phase: 'entry' | 'exit',
  step: GateStep,
  gates: readonly DocumentGate[],
  drafts?: GateDrafts,
): Promise<void> {
  if (gates.length === 0) {
    return;
  }

  const unsatisfied = (await evaluateGates(documents, subject, gates, drafts)).filter(
    (gate) => gate.status === 'unsatisfied',
  );
  if (unsatisfied.length > 0) {
    throw new GateUnsatisfiedError(phase, step, unsatisfied);
  }
}
