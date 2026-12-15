import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import type {
  AddOwnerAgentNoteBody,
  AddOwnerAgentNoteResult,
} from '@nevo/specflow-contracts/notes';
import { useAppServices } from '../../../app/useAppServices';
import { writeOutcomeUnknown } from '../../../shared/http/apiErrorCode';
import { sendRetained, type RequestAttempt } from '../../../shared/operations/retainedRequest';
import { invalidateAfterTaskChange } from '../../tasks/authoring/queries';
import { invalidateAgentNotes } from '../read-model';

/** The owner's new note as the dialog sends it (no request id). */
export type NoteAddInput = Omit<AddOwnerAgentNoteBody, 'requestId'>;

type Retained = NoteAddInput & Record<string, unknown> & { requestId: string };

/**
 * The owner's new note (#328 S2): an ordinary note, or a decision request about the whole
 * Specification. As a change, a request whose answer was lost keeps its `requestId` (the note id is
 * derived from it), so pressing again records the same note once; whatever the answer, the notes,
 * the projection and the workspace are read again.
 */
export function useNoteAdd(specId: string) {
  const { agentNotesApi } = useAppServices();
  const queryClient = useQueryClient();
  const [attempt] = useState<{ current: RequestAttempt<Retained> | null }>(() => ({
    current: null,
  }));

  return useMutation<AddOwnerAgentNoteResult, Error, NoteAddInput>({
    mutationFn: (input) =>
      sendRetained(
        attempt,
        input as Omit<Retained, 'requestId'>,
        (body) => agentNotesApi.add(specId, body as AddOwnerAgentNoteBody),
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
