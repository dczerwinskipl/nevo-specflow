import type {
  AgentNoteListResponse,
  ChangeAgentNoteResult,
  RejectAgentNoteBody,
  ReopenAgentNoteBody,
  ResolveAgentNoteBody,
  RetargetAgentNoteBody,
} from '@nevo/specflow-contracts/notes';
import type { ApiTransport } from '../../../api';

/** The owner's change of a note as the Runtime takes it: the action and its body (with `requestId`). */
export type AgentNoteChangeRequest =
  | { readonly action: 'resolve'; readonly body: ResolveAgentNoteBody }
  | { readonly action: 'reject'; readonly body: RejectAgentNoteBody }
  | { readonly action: 'reopen'; readonly body: ReopenAgentNoteBody }
  | { readonly action: 'retarget'; readonly body: RetargetAgentNoteBody };

/**
 * The agent notes of a Specification (`/api/specs/:specId/notes`, ADR 0031 and 0032): every note with
 * its state and history, and the owner's changes (resolve, reject, reopen, retarget; `spec.manage`).
 */
export interface AgentNotesApi {
  list(specId: string, signal?: AbortSignal): Promise<AgentNoteListResponse>;
  change(
    specId: string,
    noteId: string,
    request: AgentNoteChangeRequest,
  ): Promise<ChangeAgentNoteResult>;
}

export const agentNotesReadOperation = 'notes.list';

export function createRuntimeAgentNotesApi(transport: ApiTransport): AgentNotesApi {
  return {
    list: (specId, signal) =>
      transport.get(`/api/specs/${encodeURIComponent(specId)}/notes`, {
        signal,
        operation: agentNotesReadOperation,
      }),
    change: (specId, noteId, { action, body }) =>
      transport.post(
        `/api/specs/${encodeURIComponent(specId)}/notes/${encodeURIComponent(noteId)}/${action}`,
        body,
        { operation: `notes.${action}` },
      ),
  };
}
