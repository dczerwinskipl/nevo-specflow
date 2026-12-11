import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { ChangeAgentNoteResult } from '@nevo/specflow-contracts/notes';
import { useAppServices } from '../../../app/useAppServices';
import { writeOutcomeUnknown } from '../../../shared/http/apiErrorCode';
import { sendRetained, type RequestAttempt } from '../../../shared/operations/retainedRequest';
import type { AgentNoteChangeRequest } from '../read-model';
import { invalidateAgentNotes } from '../read-model';

/** One owner change as the dialog sends it: the note, the action and its fields (no request id). */
export type NoteChangeInput = WithoutRequestId<AgentNoteChangeRequest>;

type WithoutRequestId<Request> = Request extends { action: infer Action; body: infer Body }
  ? { readonly noteId: string; readonly action: Action; readonly fields: Omit<Body, 'requestId'> }
  : never;

type Retained = Record<string, unknown> & { requestId: string };

/**
 * The owner's change of one note (resolve, reject, reopen, retarget): the one owner of the request for
 * every dialog of the page. A request whose answer was lost keeps its `requestId`, so pressing again
 * repeats the same change (the Runtime replays it) instead of making a second one; a definite answer
 * (applied or refused) releases it. Whatever the answer, the notes are read again: the list, counts
 * and the Overview follow the Runtime, never a local patch.
 */
export function useNoteChange(specId: string) {
  const { agentNotesApi } = useAppServices();
  const queryClient = useQueryClient();
  // The idempotency key of an unconfirmed attempt, owned by this page (not UI state).
  const [attempt] = useState<{ current: RequestAttempt<Retained> | null }>(() => ({
    current: null,
  }));

  return useMutation<ChangeAgentNoteResult, Error, NoteChangeInput>({
    mutationFn: ({ noteId, action, fields }) =>
      sendRetained(
        attempt,
        { noteId, action, ...fields },
        ({ requestId }) =>
          agentNotesApi.change(specId, noteId, {
            action,
            body: { ...fields, requestId },
          } as AgentNoteChangeRequest),
        'requestId',
        (error) => !writeOutcomeUnknown(error),
      ),
    onSettled: () => invalidateAgentNotes(queryClient, specId),
  });
}
