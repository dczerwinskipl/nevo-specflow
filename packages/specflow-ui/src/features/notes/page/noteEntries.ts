import type {
  AgentNoteEntry,
  AgentNoteEvent,
  AgentNoteStatus,
  AgentNoteCounts,
} from '@nevo/specflow-contracts/documents';
import { decisionsFirst } from '../decisions/decisionRequests';

/**
 * What the Notes page and the Overview preview derive from the list read (ADR 0032). Every status,
 * filter and count is the EFFECTIVE status the Runtime folded: a note whose resolving Task went away,
 * or whose history forked with heads that disagree, reads `open`.
 */

export type AgentNoteFilter = AgentNoteStatus | 'all';

export const NOTE_FILTERS: readonly AgentNoteFilter[] = ['open', 'done', 'rejected', 'all'];

/** The filter counts: the Runtime's counts of the whole Specification, and All their sum. */
export function filterCounts(counts: AgentNoteCounts): Record<AgentNoteFilter, number> {
  return { ...counts, all: counts.open + counts.done + counts.rejected };
}

/**
 * The note was changed in two places with outcomes that disagree (P5): it reads open until a change
 * joins them. A fork whose heads agree keeps that outcome and is no conflict.
 */
export function isConflict(entry: AgentNoteEntry): boolean {
  const { diverged, status } = entry.state;

  return (
    diverged !== undefined && status === 'open' && diverged.heads.some((h) => h.status !== 'open')
  );
}

/**
 * The resolve or reject that decided the note's stored status, when one did: the Resolution of a
 * done or rejected note, and the earlier resolution of a note open again because its Task went away.
 */
export function closingEvent(entry: AgentNoteEntry): AgentNoteEvent | undefined {
  const { statusEventId } = entry.state;
  const event = entry.events.find((candidate) => candidate.id === statusEventId);

  return event && (event.change.kind === 'resolve' || event.change.kind === 'reject')
    ? event
    : undefined;
}

const newestFirst = (a: AgentNoteEntry, b: AgentNoteEntry) =>
  b.state.changedAt.localeCompare(a.state.changedAt);

/**
 * Open decision requests first (waiting for the owner, then decided and not carried out; oldest
 * first in each, #328 S2), then the other open notes, then the done and rejected ones; the latest
 * change first in each. The same order everywhere (the list, the Overview preview).
 */
export function orderNotes(entries: readonly AgentNoteEntry[]): AgentNoteEntry[] {
  const open = entries.filter((entry) => entry.state.status === 'open').sort(newestFirst);
  const closed = entries.filter((entry) => entry.state.status !== 'open').sort(newestFirst);

  return [...decisionsFirst(open), ...closed];
}

export function filterNotes(
  entries: readonly AgentNoteEntry[],
  filter: AgentNoteFilter,
): AgentNoteEntry[] {
  return orderNotes(
    filter === 'all' ? entries : entries.filter((entry) => entry.state.status === filter),
  );
}

/** The Overview preview: at most three, in the list's order (no open note: the latest closed). */
export function previewNotes(entries: readonly AgentNoteEntry[]): AgentNoteEntry[] {
  return orderNotes(entries).slice(0, 3);
}
