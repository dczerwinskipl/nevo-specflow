import type { GateStatus } from '@nevo/specflow-contracts/workflow';
import { message, type Message } from '../../../i18n/message';

/** A document type id as a word (`behaviour` -> `Behaviour`). */
function typeWord(id: string): string {
  const words = id.replace(/[-_.]+/g, ' ').trim();

  return words ? words[0]!.toUpperCase() + words.slice(1) : id;
}

/**
 * The facts of a gate the UI words itself: a declared label is shown as it is; otherwise the
 * Engine's derived label is never shown or parsed, the words come from `documentType` and
 * `requiredSections`.
 */
export type GateFacts = Pick<
  GateStatus,
  'label' | 'labelDeclared' | 'documentType' | 'requiredSections'
> &
  Partial<Pick<GateStatus, 'scope' | 'content'>>;

export interface GateLine {
  /** What the gate needs: "behaviour.md has an Acceptance section", or the declared label. */
  readonly label: Message | string;
  /** The label names the gate's document already: a met gate does not name it again. */
  readonly namesDocument: boolean;
  /**
   * What is still missing, the same words in Now's checklist and the Finish dialog: "not yet", with
   * the missing sections only when the label does not name exactly those ("not yet · Risks section
   * missing"); or why the gate cannot be met as things are ("its file is missing").
   */
  readonly detail?: Message;
  /** The gate is an open item (nothing is broken): no document yet, or sections still to write. */
  readonly open: boolean;
}

/**
 * What a gate needs, in people's words: "behaviour.md has an Acceptance section" (the file name when
 * the page knows it, else the document type: "A Behaviour document has …"). A declared label is
 * shown as it is.
 */
export function gateLabel(gate: GateFacts, name?: string): Message | string {
  if (gate.labelDeclared) {
    return gate.label;
  }

  const type = typeWord(gate.documentType);
  // A `drafts` gate asks it of each draft Task the step produced ("Each draft task's Task
  // document …"); the file name of one document would not say that.
  const drafts = gate.scope?.kind === 'drafts';
  const typeDocument = message('workflowExecution.gate.typeDocument', { type });
  const subject = drafts
    ? message('workflowExecution.gate.draftsSubject', { type })
    : (name ?? typeDocument);
  const sections = gate.requiredSections;
  if (sections.length === 0) {
    // `content: non-baseline`: more than the initial content SpecFlow wrote.
    return gate.content === 'non-baseline'
      ? message('workflowExecution.gate.isWritten', { subject })
      : drafts
        ? message('workflowExecution.gate.draftsHaveDocument', { type })
        : typeDocument;
  }

  return message(
    sections.length > 1
      ? 'workflowExecution.gate.hasSections'
      : /^[aeiou]/iu.test(sections[0]!)
        ? 'workflowExecution.gate.hasSectionVowel'
        : 'workflowExecution.gate.hasSection',
    { subject, sections: [...sections] },
  );
}

/**
 * One gate as a line: its label and what is missing. `name` is the file name of the gate's document
 * (`behaviour.md`) when the page knows it; without it the document type stands in ("A Behaviour
 * document").
 */
export function gateLine(
  gate: GateFacts &
    Pick<GateStatus, 'status' | 'reason' | 'missingSections'> &
    Partial<Pick<GateStatus, 'drafts'>>,
  name?: string,
): GateLine {
  const sections = gate.requiredSections;
  const drafts = gate.scope?.kind === 'drafts';
  const label = gateLabel(gate, drafts ? undefined : name);
  const namesDocument = !drafts && !gate.labelDeclared && sections.length > 0 && name !== undefined;

  if (gate.status === 'satisfied') {
    return { label, namesDocument, open: false };
  }

  // The draft Tasks that fail it, counted here and listed by the page under the line.
  const failing = drafts ? (gate.drafts ?? []) : [];
  if (failing.length > 0) {
    return {
      label,
      namesDocument,
      detail: message(
        failing.every((draft) => draft.reason === 'content-baseline')
          ? 'workflowExecution.gate.draftsInitialContent'
          : 'workflowExecution.gate.draftsNotMet',
        { count: failing.length },
      ),
      open: true,
    };
  }

  switch (gate.reason) {
    case 'file-missing':
      return {
        label,
        namesDocument,
        detail: message('workflowExecution.gate.fileMissing'),
        open: false,
      };
    case 'unreadable':
      return {
        label,
        namesDocument,
        detail: message('workflowExecution.gate.unreadable'),
        open: false,
      };
    case 'content-baseline':
      // An open item: the document is there, it still holds only its initial content.
      return {
        label,
        namesDocument,
        detail: message('workflowExecution.gate.initialContentOnly'),
        open: true,
      };
    case 'sections-missing': {
      const missing = gate.missingSections ?? [];
      // The label names the missing sections already ("task.md has a Verification section"):
      // "not yet" says the rest. A derived label names them only when they are all it requires.
      const said = gate.labelDeclared
        ? missing.every((section) => gate.label.toLowerCase().includes(section.toLowerCase()))
        : missing.join('\n') === sections.join('\n');

      return {
        label,
        namesDocument,
        detail:
          said || missing.length === 0
            ? message('workflowExecution.gate.notYet')
            : message(
                missing.length > 1
                  ? 'workflowExecution.gate.notYetSections'
                  : 'workflowExecution.gate.notYetSection',
                { sections: missing },
              ),
        open: true,
      };
    }

    default:
      return { label, namesDocument, detail: message('workflowExecution.gate.notYet'), open: true };
  }
}
