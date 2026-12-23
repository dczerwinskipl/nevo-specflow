import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { ChangeAgentNotesBody, ChangeAgentNotesResult } from '@nevo/specflow-contracts/notes';
import { useAppServices } from '../../../app/useAppServices';
import { writeOutcomeUnknown } from '../../../shared/http/apiErrorCode';
import { sendRetained, type RequestAttempt } from '../../../shared/operations/retainedRequest';
import { invalidateAfterTaskChange } from '../../tasks/authoring/queries';
import { invalidateAgentNotes } from '../read-model';

/** One change of several notes as the dialog sends it (no request id). */
export type NotesBatchInput = Omit<ChangeAgentNotesBody, 'requestId'>;
export type NotesBatchChange = NotesBatchInput['change'];

/**
 * The owner's one change of several notes. As a change of one note, a request whose answer was lost
 * keeps its `requestId`, so pressing again repeats it instead of making a second one, and whatever
 * the answer the notes, the projection and the workspace are read again. The result says for every
 * note whether it was recorded or refused.
 */
export function useNotesBatch(specId: string) {
  const { agentNotesApi } = useAppServices();
  const queryClient = useQueryClient();
  const [attempt] = useState<{ current: RequestAttempt<ChangeAgentNotesBody> | null }>(() => ({
    current: null,
  }));

  return useMutation<ChangeAgentNotesResult, Error, NotesBatchInput>({
    mutationFn: (input) =>
      sendRetained(
        attempt,
        input,
        (body) => agentNotesApi.changeMany(specId, body),
        'requestId',
        (error) => !writeOutcomeUnknown(error),
      ),
    onSettled: () =>
      Promise.all([
        invalidateAgentNotes(queryClient, specId),
        invalidateAfterTaskChange(queryClient, specId),
      ]),
  });
}
