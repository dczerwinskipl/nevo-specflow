import { WorkflowError } from '../errors';
import type { WorkflowDependencies } from '../operations/loaded-execution';
import { decisionFactsOf } from '../operations/decision-facts';
import { readAgentNoteEntries } from './read';

/**
 * Refuses (`WORKFLOW_NOTE_STATE_INVALID`) unless the owner's decision is still the one in force and no
 * step of the workflow carries it out by now: not replaced, not given back, its request neither closed
 * nor taken by a Task. For the admission of the Turn that is to carry it out: it runs inside the project
 * control lock the caller holds, so it takes none, and the owner cannot decide between it and the claim.
 */
export async function assertDecisionInForce(
  { store, catalogue }: Pick<WorkflowDependencies, 'store' | 'catalogue'>,
  request: { readonly specId: string; readonly noteId: string; readonly decisionId: string },
): Promise<void> {
  const { specId, noteId, decisionId } = request;
  const snapshot = await store.read(specId);
  const entry = (await readAgentNoteEntries(store, specId, snapshot)).find(
    ({ note }) => note.id === noteId,
  );
  const { status, decision, plan } = entry?.state ?? {};
  if (
    status !== 'open' ||
    decision?.phase !== 'awaiting-execution' ||
    decision.current?.eventId !== decisionId ||
    plan !== undefined
  ) {
    throw new WorkflowError(
      'WORKFLOW_NOTE_STATE_INVALID',
      'The decision changed before its agent started, so the agent was not started.',
    );
  }

  const executor = decisionFactsOf(catalogue, snapshot)?.executor;
  if (executor === undefined || executor.kind === 'step') {
    throw new WorkflowError(
      'WORKFLOW_NOTE_STATE_INVALID',
      executor === undefined
        ? 'The workflow of the Specification ended or changed, so no agent carries out this decision.'
        : `The step "${executor.title}" carries out this decision now.`,
    );
  }
}
