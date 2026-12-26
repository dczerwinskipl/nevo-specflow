import type { AgentNoteEntry } from '@nevo/specflow-contracts/documents';

/**
 * What the step that drafts Tasks is asked for: the feedback its agent reads. In English, as every
 * text SpecFlow writes for an agent; what the owner adds is kept as written.
 */
export function tasksRequest(notes: readonly AgentNoteEntry[], guidance: string): string {
  const added = guidance.trim();

  return [
    'Create Tasks for the agent notes below. Group notes that belong together into one Task. Resolve each note as `task-created` with the Task that handles it. Do not change finished Tasks. The owner left the other open notes out: when one of them holds your finish, ask the owner in the Session what to do with it.',
    ...(added ? [`From the owner:\n${added}`] : []),
    `Notes:\n${notes.map(({ note }) => `- ${note.id}`).join('\n')}`,
  ].join('\n\n');
}
