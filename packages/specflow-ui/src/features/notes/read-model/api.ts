import type { AgentNoteListResponse } from '@nevo/specflow-contracts/notes';
import type { ApiTransport } from '../../../api';

/** The agent notes of a Specification (`/api/specs/:specId/notes`, ADR 0031): read only. */
export interface AgentNotesApi {
  list(specId: string, signal?: AbortSignal): Promise<AgentNoteListResponse>;
}

export const agentNotesReadOperation = 'notes.list';

export function createRuntimeAgentNotesApi(transport: ApiTransport): AgentNotesApi {
  return {
    list: (specId, signal) =>
      transport.get(`/api/specs/${encodeURIComponent(specId)}/notes`, {
        signal,
        operation: agentNotesReadOperation,
      }),
  };
}
