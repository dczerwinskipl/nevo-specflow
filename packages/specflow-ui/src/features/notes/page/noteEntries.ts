import type { AgentNote, AgentNoteRef } from '@nevo/specflow-contracts/documents';

/*
 * MOCK (#350 S2, owner acceptance): the read model the Notes page and the Overview preview show,
 * as the S1 design names it (`AgentNoteEntry` = the stored note, its folded state and its events).
 * Local types until S1's contracts exist; the implementation slice replaces them with the
 * contracts' types and the list read.
 */

export type AgentNoteStatus = 'open' | 'done' | 'rejected';

export type AgentNoteResolutionKind =
  'implemented' | 'task-created' | 'task-updated' | 'already-addressed';

/** Who wrote a change: an agent's attempt, an agent in a conversation, or the owner. */
export type AgentNoteAuthor =
  | {
      readonly kind: 'attempt';
      readonly step: string;
      readonly stepTitle?: string;
      readonly attempt: number;
      readonly taskId?: string;
    }
  | { readonly kind: 'session'; readonly sessionId: string }
  | { readonly kind: 'owner'; readonly name: string };

export type AgentNoteChange =
  | {
      readonly kind: 'resolve';
      readonly resolution: AgentNoteResolutionKind;
      readonly reason: string;
      readonly taskId?: string;
      readonly refs?: readonly AgentNoteRef[];
    }
  | { readonly kind: 'reject'; readonly reason: string; readonly refs?: readonly AgentNoteRef[] }
  | { readonly kind: 'reopen'; readonly reason: string }
  | { readonly kind: 'retarget'; readonly taskId: string | null; readonly reason?: string };

export interface AgentNoteEvent {
  readonly id: string;
  readonly at: string;
  readonly author: AgentNoteAuthor;
  readonly change: AgentNoteChange;
  /** The attempt's commit that holds the change, when it is known. */
  readonly commit?: string;
}

export interface AgentNoteState {
  /**
   * The effective status (P2): a note whose resolving Task was removed or cancelled reads `open`
   * (with `reopenedBy`), and a note changed in two places reads `open` (with `diverged`).
   */
  readonly status: AgentNoteStatus;
  readonly target: { readonly taskId?: string };
  /** The change that closed the note (done or rejected), also kept when it is open again. */
  readonly closedBy?: AgentNoteEvent;
  readonly changedAt: string;
  /** Open again because the Task of a task-created/task-updated resolution is gone (P2). */
  readonly reopenedBy?: {
    /** When the Task was removed or cancelled: the note's latest change. */
    readonly at: string;
    readonly taskId: string;
    readonly reason: 'task-removed' | 'task-cancelled';
  };
  /** Two changes made in different places from the same state (P5): both, oldest first. */
  readonly diverged?: readonly [AgentNoteEvent, AgentNoteEvent];
}

export interface AgentNoteEntry {
  readonly note: AgentNote;
  readonly state: AgentNoteState;
  /** Oldest first. */
  readonly events: readonly AgentNoteEvent[];
}

export type AgentNoteFilter = AgentNoteStatus | 'all';

export interface AgentNoteCounts {
  readonly open: number;
  readonly done: number;
  readonly rejected: number;
  readonly total: number;
}

export function countNotes(entries: readonly AgentNoteEntry[]): AgentNoteCounts {
  const count = (status: AgentNoteStatus) =>
    entries.filter((entry) => entry.state.status === status).length;

  return {
    open: count('open'),
    done: count('done'),
    rejected: count('rejected'),
    total: entries.length,
  };
}

const newestFirst = (a: string, b: string) => b.localeCompare(a);

/**
 * When the note last changed: recorded, its latest event, or when it became open again because its
 * Task went away. The row shows it and the lists sort by it.
 */
export function latestChangeOf(entry: AgentNoteEntry): string {
  const { state } = entry;
  const times = [entry.note.createdAt, state.changedAt, state.reopenedBy?.at ?? ''];

  return times.reduce((latest, time) => (time > latest ? time : latest));
}

/**
 * Open notes first, then the done and rejected ones; latest change first in each (a note that has
 * just become open again comes first). The same order everywhere (the list, the Overview preview).
 */
export function orderNotes(entries: readonly AgentNoteEntry[]): AgentNoteEntry[] {
  const byLatest = (a: AgentNoteEntry, b: AgentNoteEntry) =>
    newestFirst(latestChangeOf(a), latestChangeOf(b));
  const open = entries.filter((entry) => entry.state.status === 'open').sort(byLatest);
  const closed = entries.filter((entry) => entry.state.status !== 'open').sort(byLatest);

  return [...open, ...closed];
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
