import { createContext, useContext, type ReactNode } from 'react';
import type { NoteActionRequest } from './NoteDetails';
import type { AgentNoteEntry } from './noteEntries';

/*
 * MOCK (#350 S2): where the Notes page and the Overview preview take their notes from. Stories
 * provide fixture entries; the implementation slice replaces this with the S1 list read
 * (`GET /api/specs/:specId/notes?status=…` with `counts`). Without a provider (the real app on
 * this mock branch) the Overview keeps today's section and the page has no notes.
 */
export interface AgentNotesMockSource {
  readonly entries: readonly AgentNoteEntry[];
  /** A dialog open from the start (the dialog stories). */
  readonly initialAction?: NoteActionRequest;
  /** With `initialAction`: the empty-submit errors shown. */
  readonly showValidation?: boolean;
  /** The Specification has ended: its notes cannot be changed. */
  readonly specEnded?: boolean;
  /** The list read failed (the load-error story). */
  readonly loadError?: boolean;
}

const AgentNotesMockContext = createContext<AgentNotesMockSource | null>(null);

export function AgentNotesMockProvider({
  children,
  ...source
}: AgentNotesMockSource & { readonly children: ReactNode }) {
  return <AgentNotesMockContext.Provider value={source}>{children}</AgentNotesMockContext.Provider>;
}

/** The mock's notes, or `null` without a provider. */
export function useAgentNotesMockSource(): AgentNotesMockSource | null {
  return useContext(AgentNotesMockContext);
}
