import { createHash } from 'node:crypto';

import { AGENT_ROUTING_TITLE } from '@nevo/specflow-engine';

import { UNCONFIRMED_FINDINGS_TITLE } from './findings';
import type { BriefSection, BriefSectionId } from './render';

/**
 * The incremental brief (ADR 0026 D13, owner decision of 2026-12-09, superseding "no delta brief"):
 * what a Turn's request carries of the full brief, given the sections SpecFlow already delivered
 * into the same native conversation (the Session's brief delivery registry). Deterministic, no
 * model call: each section is compared by the sha256 of its id and text with the last delivered
 * version.
 *
 * - new (never delivered in this conversation): sent;
 * - unchanged: left out, named in the `delivery` notice;
 * - written by the agent itself in this conversation (`written`: its previous attempt): left out,
 *   named in the notice, whatever was delivered. SpecFlow did not deliver it, so it is recorded
 *   apart ({@link OWN}) and the conversation's next Turns leave the same text out as its own too;
 * - changed: sent again, marked updated after its heading (it replaces the earlier version);
 * - delivered earlier but not part of this Turn's brief: withdrawn by name in the notice;
 * - an always-sent section ({@link ALWAYS_SENT}): sent every Turn whatever was delivered.
 *
 * With nothing delivered (a fresh Session, a new native conversation, a context the provider
 * reported compacted) every section is new and the result is the full brief, unchanged.
 */

/**
 * Sent in every Turn: the attempt's parameters, the step's goal and instructions, the handoff, the
 * what the attempt does about findings, the operations this Turn may call, where each message belongs
 * and how the step finishes (its exit contract), so the current execution context and permissions are
 * never only "earlier in this conversation". The list of open findings itself is left out when it is
 * unchanged, like any other content. The owner's answers and messages are appended by the request
 * itself, always.
 */
export const ALWAYS_SENT: ReadonlySet<BriefSectionId> = new Set<BriefSectionId>([
  'header',
  'purpose',
  'step-instructions',
  'handoff',
  'findings-handling',
  'operations-allowed',
  'routing',
  'finishing',
]);

/** A section's name in the `delivery` notice. */
export const BRIEF_SECTION_TITLES: Readonly<Record<BriefSectionId, string>> = {
  header: 'Brief header',
  delivery: 'Delivery notice',
  purpose: 'Purpose',
  'step-instructions': 'Step instructions',
  archetype: 'Archetype',
  role: 'Your role',
  task: 'Task',
  'notes-accounting': 'Agent notes this Task has to answer for',
  dependencies: "What this Task's dependencies delivered",
  handoff: 'Handoff from the previous step',
  'previous-attempt': "This step's previous attempt",
  findings: 'Findings',
  'unconfirmed-findings': UNCONFIRMED_FINDINGS_TITLE,
  'findings-handling': 'Handling findings',
  continuation: 'Continuing interrupted work',
  'restored-work': 'Restored work',
  'task-context': 'Task context',
  documents: 'Documents',
  'document-registration': 'Registering a document',
  'task-types': 'Task types',
  tasks: 'Tasks of this Specification',
  notes: 'Agent notes',
  'notes-handling': 'Handling agent notes',
  'decision-requests': 'Decision requests',
  'task-origin-notes': 'Why this Task exists: agent notes it was planned for',
  'repository-instructions': 'Repository instructions',
  'repository-knowledge': 'Repository knowledge',
  'operations-allowed': 'Operations you may call in this Turn',
  'operations-syntax': 'Operation syntax',
  routing: AGENT_ROUTING_TITLE,
  finishing: 'Finishing this step',
  'draft-tasks': 'Task drafts of this step',
  rules: 'Rules',
  'owner-answers': 'Answers the owner gave',
  'owner-messages': 'Messages from the owner',
};

/** The line that marks a section sent again because it changed (after its `#` heading, if any). */
export const UPDATED_MARK =
  '[Updated: this section changed since SpecFlow delivered it earlier in this conversation; this version replaces it.]';

/** A section's fingerprint: the sha256 of its id and its text. */
export function sectionDigest(section: BriefSection): string {
  return createHash('sha256')
    .update(`${section.id}\n${section.lines.join('\n')}`)
    .digest('hex');
}

/**
 * A section SpecFlow delivered into the native conversation: its id and fingerprint, or a value that
 * equals no fingerprint when its delivery is uncertain (sent again when it applies, withdrawn again
 * when it does not).
 */
export interface DeliveredSection {
  readonly section: string;
  readonly sha256: string;
}

/**
 * What a Turn records once its provider confirmed the delivery: every section of the full brief by
 * its fingerprint (sent or left out, both are in the conversation now; the agent's own work under
 * {@link OWN}), and each withdrawn section with `sha256: null` (forgotten, so it is announced once).
 */
export interface BriefDeliveryEntry {
  readonly section: string;
  readonly sha256: string | null;
}

export interface IncrementalBrief {
  /** The sections the request carries, in the brief's order, the `delivery` notice after `header`. */
  readonly sections: readonly BriefSection[];
  /** The ids of the sections left out as already delivered unchanged. */
  readonly omitted: readonly BriefSectionId[];
  /** The ids of the sections sent again because they changed. */
  readonly updated: readonly BriefSectionId[];
  /** The ids of the sections delivered earlier that this Turn's brief no longer has. */
  readonly withdrawn: readonly string[];
  /** What the Turn records once its delivery is confirmed. */
  readonly record: readonly BriefDeliveryEntry[];
}

/** Prefixes the id of a section the agent of the conversation wrote itself, in the record. */
const OWN = 'own-';

const titleOf = (id: string): string =>
  id in BRIEF_SECTION_TITLES ? BRIEF_SECTION_TITLES[id as BriefSectionId] : id;

/**
 * The incremental brief of `full` (the full brief's sections) for a conversation that already holds
 * `delivered`. `recovery` is the read that prints the full brief of this Turn; `written` names the
 * sections whose content the agent of this conversation wrote in it.
 */
export function incrementalBrief(
  full: readonly BriefSection[],
  delivered: readonly DeliveredSection[],
  recovery: string,
  written: ReadonlySet<BriefSectionId> = new Set(),
): IncrementalBrief {
  const known = new Map(delivered.map((entry) => [entry.section, entry.sha256]));
  const sent: BriefSection[] = [];
  const omitted: BriefSectionId[] = [];
  const own = new Set<BriefSectionId>();
  const updated: BriefSectionId[] = [];
  const record: BriefDeliveryEntry[] = [];
  for (const section of full) {
    const sha = sectionDigest(section);
    if (written.has(section.id) || known.get(OWN + section.id) === sha) {
      own.add(section.id);
      omitted.push(section.id);
      record.push({ section: OWN + section.id, sha256: sha });
      continue;
    }

    record.push({ section: section.id, sha256: sha });
    const before = known.get(section.id);
    if (before === undefined || ALWAYS_SENT.has(section.id)) {
      sent.push(section);
    } else if (before === sha) {
      omitted.push(section.id);
    } else {
      updated.push(section.id);
      const [first = '', ...rest] = section.lines;
      sent.push({
        id: section.id,
        lines: first.startsWith('#')
          ? [first, UPDATED_MARK, ...rest]
          : [UPDATED_MARK, ...section.lines],
      });
    }
  }

  const present = new Set<string>(full.map((section) => section.id));
  const gone = delivered
    .map((entry) => entry.section)
    .filter((id) =>
      id.startsWith(OWN) ? !own.has(id.slice(OWN.length) as BriefSectionId) : !present.has(id),
    )
    .sort();
  const withdrawn = gone.filter((id) => !id.startsWith(OWN));
  for (const section of gone) {
    record.push({ section, sha256: null });
  }

  const notice = deliveryNotice(omitted, own, withdrawn, recovery);
  const sections = notice
    ? sent.flatMap((section) => (section.id === 'header' ? [section, notice] : [section]))
    : sent;

  return { sections, omitted, updated, withdrawn, record };
}

/**
 * The `delivery` notice: which sections this request leaves out because the conversation holds them
 * unchanged, the read that prints them all, and which sections delivered
 * earlier no longer apply. Absent when nothing is left out or withdrawn (a full brief).
 */
function deliveryNotice(
  omitted: readonly BriefSectionId[],
  own: ReadonlySet<BriefSectionId>,
  withdrawn: readonly string[],
  recovery: string,
): BriefSection | undefined {
  if (omitted.length === 0 && withdrawn.length === 0) {
    return undefined;
  }

  const unchanged = omitted.filter((id) => !own.has(id));

  return {
    id: 'delivery',
    lines: [
      '## Delivered earlier in this conversation',
      ...(unchanged.length > 0
        ? [
            `Left out because SpecFlow delivered them earlier in this conversation and they are unchanged; they still apply: ${unchanged.map(titleOf).join(', ')}.`,
          ]
        : []),
      ...(own.size > 0
        ? [
            `Left out because it is your own work in this conversation: ${[...own].map(titleOf).join(', ')}.`,
          ]
        : []),
      ...(omitted.length > 0
        ? [
            `If you do not have them in your context any more, print the full brief of this Turn with ${recovery}.`,
          ]
        : []),
      ...(withdrawn.length > 0
        ? [
            `No longer applies in this Turn (delivered earlier in this conversation): ${withdrawn.map(titleOf).join(', ')}. Do not follow those sections any more; this brief replaces them.`,
          ]
        : []),
    ],
  };
}
