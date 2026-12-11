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
 * Who a `drafts` gate refusal advises: an agent planner drafts with `tasks create` and lists the
 * draft; an owner's Tasks created by hand are manual, never judged and never listed. Absent: both.
 */
export type DraftsAdvice = 'agent' | 'owner';

/** How to fix a draft whose document is still at its initial content, for whoever finishes. */
function initialContentAdvice(specId: string, advice: DraftsAdvice | undefined): string {
  const write = `write it (\`specs documents save ${specId} <document-id> --task <task-id> --expected-revision <revision> --content-file <file>\`) or accept its initial content as it is (\`specs documents accept-initial ${specId} <document-id> --task <task-id> --expected-revision <revision>\`); the revision is the document's in \`specs documents list ${specId} --task <task-id>\``;
  const agent = `A Task that only your \`--tasks-file\` creates gets just its generated document: create the draft first with its scope (\`tasks create ${specId} ... --content-file <file>\`), then list it.`;
  const owner = `A Task that only the \`--tasks-file\` creates cannot pass: add it by hand instead (New task, or \`tasks create ${specId} ...\`, optionally with \`--content-file <file>\`) and leave it out of the \`--tasks-file\` list; Tasks created by hand are not judged.`;
  const listed = `For a draft the step produced, ${write}.`;

  switch (advice) {
    case 'agent':
      return `${listed} ${agent} Then finish again.`;
    case 'owner':
      return `${listed} ${owner} Then finish again.`;
    case undefined:
      return `${listed} An agent planner: ${agent} An owner: ${owner} Then finish again.`;
  }
}

/**
 * How one unsatisfied gate reads in a refusal. A `drafts` gate names each failing Task and its
 * document, and says how to fix it for whoever finishes (`advice`): write the content, or accept
 * the initial content as it is; and what to do about a Task only the finish's list would create.
 */
function refusalText(gate: GateStatus, advice?: DraftsAdvice): string {
  if (gate.drafts === undefined) {
    return `${gate.label} (${gate.reason ?? 'unsatisfied'})`;
  }

  const tasks = gate.drafts
    .map(
      (draft) =>
        `Task ${draft.taskId} "${draft.title}" (${draftDocumentName(draft.documentId, gate.documentType)}: ${draft.reason})`,
    )
    .join(', ');
  const initial = gate.drafts.some((draft) => draft.reason === 'content-baseline')
    ? ` ${initialContentAdvice(gate.scope.specId, advice)}`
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

  constructor(
    phase: 'entry' | 'exit',
    step: GateStep,
    gates: readonly GateStatus[],
    advice?: DraftsAdvice,
  ) {
    super(
      'WORKFLOW_GATE_UNSATISFIED',
      sentence(
        `The step "${step.title}" cannot ${phase === 'entry' ? 'start' : 'finish'} yet: ${gates
          .map((gate) => refusalText(gate, advice))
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
  advice?: DraftsAdvice,
): Promise<void> {
  if (gates.length === 0) {
    return;
  }

  const unsatisfied = (await evaluateGates(documents, subject, gates, drafts)).filter(
    (gate) => gate.status === 'unsatisfied',
  );
  if (unsatisfied.length > 0) {
    throw new GateUnsatisfiedError(phase, step, unsatisfied, advice);
  }
}
