import {
  requiredDocumentType,
  type DocumentContainer,
} from '../../specs/documents/changes/plan/container';
import { TASK_MAIN_DOCUMENT } from '../../tasks/resource/model';
import type { EntryGate } from '../definitions/model';
import { WorkflowError } from '../errors';
import type { WorkflowSubject } from '../state/model';
import {
  evaluateDocumentGate,
  evaluateDraftsGate,
  gateScope,
  type DocumentGateStatus,
  type GateDocument,
  type GateScopeRef,
  type GateStatus,
  type NotesGateStatus,
} from './evaluate';
import type { CompletionNotes } from '../state/completion-notes';
import { evaluateNotesGate, type GateNotes } from './notes';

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
 * What a check reads beside the documents, in the state it is about: the drafts a `drafts` gate
 * judges, the notes a `notes` gate judges.
 */
export interface GateSources {
  readonly drafts?: GateDrafts;
  readonly notes?: GateNotes;
}

/**
 * The statuses of a step's gates for a subject, in declared order; reads only. A `drafts` gate
 * (only an exit gate of a step that produces Tasks) needs `drafts`, a `notes` gate needs `notes`
 * (read once); without them, it is a defect.
 */
export async function evaluateGates(
  documents: GateDocuments,
  subject: WorkflowSubject,
  gates: readonly EntryGate[],
  sources: GateSources = {},
): Promise<GateStatus[]> {
  const { drafts } = sources;
  const statuses: GateStatus[] = [];
  let notes: CompletionNotes | undefined;
  for (const gate of gates) {
    if (gate.type === 'notes') {
      if (sources.notes === undefined) {
        throw new WorkflowError(
          'WORKFLOW_STATE_CORRUPT',
          `The gate "${gate.id}" looks at agent notes, but the check read none.`,
        );
      }

      notes ??= await sources.notes.read();
      statuses.push(evaluateNotesGate(gate, subject.specId, notes));
      continue;
    }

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

/** What an agent planner does about a Task that only its `--tasks-file` would create. */
function agentListAdvice(specId: string, documentType: string): string {
  return documentType === TASK_MAIN_DOCUMENT.type
    ? `A Task that only your \`--tasks-file\` creates gets just its generated document: create the draft first with its scope (\`tasks create ${specId} ... --content-file <file>\`), then list it.`
    : `A Task that only your \`--tasks-file\` creates has no "${documentType}" document: create the draft first (\`tasks create ${specId} ...\`), add the document, then list it.`;
}

/** What an owner does about a Task that only the `--tasks-file` would create. */
function ownerListAdvice(specId: string): string {
  return `A Task that only the \`--tasks-file\` creates cannot pass: add it by hand instead (New task, or \`tasks create ${specId} ...\`, optionally with \`--content-file <file>\`) and leave it out of the \`--tasks-file\` list; Tasks created by hand are not judged.`;
}

/** The fix for a draft as `listed`, then for a Task only the list creates, for whoever finishes. */
function draftsAdvice(
  listed: string,
  specId: string,
  documentType: string,
  advice: DraftsAdvice | undefined,
): string {
  const agent = agentListAdvice(specId, documentType);
  const owner = ownerListAdvice(specId);
  switch (advice) {
    case 'agent':
      return `${listed} ${agent} Then finish again.`;
    case 'owner':
      return `${listed} ${owner} Then finish again.`;
    case undefined:
      return `${listed} An agent planner: ${agent} An owner: ${owner} Then finish again.`;
  }
}

const saveCommand = (specId: string) =>
  `\`specs documents save ${specId} <document-id> --task <task-id> --expected-revision <revision> --content-file <file>\``;
const acceptInitialCommand = (specId: string) =>
  `\`specs documents accept-initial ${specId} <document-id> --task <task-id> --expected-revision <revision>\``;
const revisionWhere = (specId: string) =>
  `the revision is the document's in \`specs documents list ${specId} --task <task-id>\``;

/** How to fix a draft whose Task scope (`task.md`) is still at its initial content. */
function initialContentAdvice(specId: string, advice: DraftsAdvice | undefined): string {
  return draftsAdvice(
    `For a draft the step produced, write it (${saveCommand(specId)}) or accept its initial content as it is (${acceptInitialCommand(specId)}); ${revisionWhere(specId)}.`,
    specId,
    TASK_MAIN_DOCUMENT.type,
    advice,
  );
}

/**
 * How to fix a draft that fails a gate on a document type other than the Task scope: the draft
 * needs its own document of that type, with every condition the gate declares (its sections, more
 * than its initial content).
 */
function documentAdvice(gate: DocumentGateStatus, advice: DraftsAdvice | undefined): string {
  const specId = gate.scope.specId;
  const type = gate.documentType;
  const needs = [
    ...(gate.requiredSections.length > 0
      ? [
          `the ${gate.requiredSections.map((section) => `"${section}"`).join(', ')} section${gate.requiredSections.length > 1 ? 's' : ''}`,
        ]
      : []),
    ...(gate.content === 'non-baseline' ? ['more than its initial content'] : []),
  ];
  const accept =
    gate.content === 'non-baseline'
      ? `, or accept its initial content as it is (${acceptInitialCommand(specId)})`
      : '';

  return draftsAdvice(
    `For a draft the step produced, add its "${type}" document (\`specs documents add ${specId} --task <task-id> --type ${type} --path <path> --content-file <file>\`) or write the one it has (${saveCommand(specId)})${accept}; ${revisionWhere(specId)}.${needs.length > 0 ? ` The document needs ${needs.join(' and ')}.` : ''}`,
    specId,
    type,
    advice,
  );
}

/**
 * How to meet a gate whose scope registers no document of its type. It names the type, which a
 * declared label may not, and works as well for a type the project no longer defines: the run keeps
 * its gates (ADR 0041), and a document is registered by its type id alone. An agent whose finish may
 * bring the document along to its subject (`finishing`) learns that too.
 */
function missingDocumentAdvice(
  gate: DocumentGateStatus,
  finishing: WorkflowSubject | undefined,
): string {
  const task = gate.scope.kind === 'task' ? ` --task ${gate.scope.taskId}` : '';
  const handOver = finishing ? handOverAdvice(finishing, gate.documentType) : undefined;

  return `no document of the type "${gate.documentType}" is registered; add it (\`specs documents add ${gate.scope.specId}${task} --type ${gate.documentType} --path <path> --content-file <file>\`)${handOver === undefined ? '' : `, or ${handOver}`}`;
}

/**
 * How an agent's finish itself brings a document of a type to its subject, in the one wording a
 * refusal and the brief use; `undefined` for the type of the required document, which no finish
 * hands over.
 */
export function handOverAdvice(
  subject: DocumentContainer,
  documentType: string,
): string | undefined {
  return documentType === requiredDocumentType(subject)
    ? undefined
    : `hand an artifact over with the finish (\`--artifact <id>@<version>=<path>:${documentType}\`)`;
}

/**
 * How one unsatisfied gate reads in a refusal. A `drafts` gate names each failing Task and its
 * document, and says how to fix it for whoever finishes (`advice`): for the Task scope, write the
 * content or accept the initial content as it is; for another document type, add or write that
 * document with every condition the gate declares; and what to do about a Task only the finish's
 * list would create.
 */
function refusalText(
  gate: GateStatus,
  advice: DraftsAdvice | undefined,
  subject: WorkflowSubject | undefined,
): string {
  if (gate.type === 'notes') {
    return notesRefusalText(gate);
  }

  if (gate.drafts === undefined) {
    const refused = `${gate.label} (${gate.reason ?? 'unsatisfied'})`;

    // A finish adds documents to its own subject only.
    const finishing = advice === 'agent' && gate.scope.kind === subject?.kind ? subject : undefined;

    return gate.reason === 'no-document'
      ? `${refused}: ${missingDocumentAdvice(gate, finishing)}`
      : refused;
  }

  const tasks = gate.drafts
    .map(
      (draft) =>
        `Task ${draft.taskId} "${draft.title}" (${draftDocumentName(draft.documentId, gate.documentType)}: ${draft.reason})`,
    )
    .join(', ');
  const fix =
    gate.documentType !== TASK_MAIN_DOCUMENT.type
      ? ` ${documentAdvice(gate, advice)}`
      : gate.drafts.some((draft) => draft.reason === 'content-baseline')
        ? ` ${initialContentAdvice(gate.scope.specId, advice)}`
        : '';

  return `${gate.label}: not yet for ${tasks}.${fix}`;
}

const FALLBACK_WORDS = {
  'task-removed': 'was removed',
  'task-cancelled': 'was cancelled',
  'task-finished': 'finished',
} as const;

/**
 * How an unsatisfied `notes` gate reads in a refusal: the open notes it names (with the Task each is
 * about, or the Task a fallen-back note was about), how many more, and the three ways to handle a
 * note, which stay distinct: resolve it, reject it with a reason, or move it to a Task that will do
 * it (it stays open there).
 */
function notesRefusalText(gate: NotesGateStatus): string {
  const files = gate.unreadable ?? [];
  const broken =
    files.length > 0
      ? `${String(files.length)} agent note file${files.length === 1 ? '' : 's'} cannot be read (${files.slice(0, 5).join(', ')}${files.length > 5 ? ` and ${String(files.length - 5)} more` : ''}); restore or correct ${files.length === 1 ? 'it' : 'them'}`
      : undefined;
  if (broken !== undefined && (gate.openCount ?? 0) === 0) {
    return `${gate.label}: ${broken}`;
  }

  const specId = gate.scope.specId;
  const listed = (gate.notes ?? []).map((note) => {
    const about =
      note.fallback !== undefined
        ? `; about Task ${note.fallback.taskId}, which ${FALLBACK_WORDS[note.fallback.reason]}`
        : note.taskId !== undefined
          ? `; about Task ${note.taskId}`
          : '';

    return `${note.noteId} "${note.title}"${about}`;
  });
  const count = gate.openCount ?? listed.length;
  const more = count > listed.length ? ` and ${String(count - listed.length)} more` : '';
  const list = `notes list ${specId} --status open${gate.noteScope === 'all' ? '' : ' --specification'}`;

  return `${gate.label}: ${broken !== undefined ? `${broken}; ` : ''}${String(count)} open note${count === 1 ? '' : 's'} (${listed.join(', ')}${more}; \`${list}\`). Handle each one: resolve it (\`notes resolve ${specId} <note-id> --as <resolution> --reason <text>\`), reject it with the reason (\`notes reject ${specId} <note-id> --reason <text>\`)${gate.noteScope === 'all' ? '' : `, or move it to the Task that will do it (\`notes edit ${specId} <note-id> --target-task <task-id>\`)`}`;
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
    subject?: WorkflowSubject,
  ) {
    super(
      'WORKFLOW_GATE_UNSATISFIED',
      sentence(
        `The step "${step.title}" cannot ${phase === 'entry' ? 'start' : 'finish'} yet: ${gates
          .map((gate) => refusalText(gate, advice, subject))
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
  gates: readonly EntryGate[],
  sources: GateSources = {},
  advice?: DraftsAdvice,
): Promise<void> {
  if (gates.length === 0) {
    return;
  }

  const unsatisfied = (await evaluateGates(documents, subject, gates, sources)).filter(
    (gate) => gate.status === 'unsatisfied',
  );
  if (unsatisfied.length > 0) {
    throw new GateUnsatisfiedError(phase, step, unsatisfied, advice, subject);
  }
}
