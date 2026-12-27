import type { AgentNoteEntry } from '@nevo/specflow-contracts/documents';
import { carryOutAgentOf } from '@nevo/specflow-engine';

import type { AgentStepExecution } from '../agent-execution';
import type { SessionWebAccess } from '../sessions';
import type { DecisionStartStore } from './store';

/** The archetype a Session works in (`''`: none was named); `undefined`: a person's conversation. */
export type RoleOfSession = (session: {
  readonly specId: string;
  readonly sessionId: string;
}) => Promise<string | undefined>;

/**
 * The role of a Session, from what it was started for: its latest step attempt, else the decision it
 * carries out. Read again each time, so it holds for a later Turn that belongs to neither. It throws
 * where a record cannot be read: that is no conversation without a role.
 */
export function createRoleOfSession({
  archetypeOfStep,
  store,
  readNote,
}: {
  readonly archetypeOfStep: (specId: string, sessionId: string) => Promise<string | undefined>;
  readonly store: Pick<DecisionStartStore, 'read'>;
  readonly readNote: (specId: string, noteId: string) => Promise<AgentNoteEntry>;
}): RoleOfSession {
  return async ({ specId, sessionId }) => {
    const ofStep = await archetypeOfStep(specId, sessionId);
    if (ofStep !== undefined) {
      return ofStep;
    }

    const start = (await store.read(specId)).findLast((entry) => entry.sessionId === sessionId);

    return (
      start &&
      // A start written down before starts named their role.
      (start.archetype ?? carryOutAgentOf(await readNote(specId, start.noteId))?.archetype ?? '')
    );
  };
}

/**
 * The role of the agent that asked for a decision (`''`: none is known). One that asked outside a step
 * attempt names no archetype, so there it is the role of its Session.
 */
export async function roleThatAsked(
  entry: AgentNoteEntry,
  specId: string,
  roleOfSession: RoleOfSession,
): Promise<string> {
  const archetype = carryOutAgentOf(entry)?.archetype;
  if (archetype !== undefined) {
    return archetype;
  }

  const asking =
    entry.events.findLast((event) => event.change.kind === 'escalate')?.author ?? entry.note.source;

  return 'sessionId' in asking
    ? ((await roleOfSession({ specId, sessionId: asking.sessionId })) ?? '')
    : '';
}

/** Whether the role of a Session may use the web. A Session of a step that no attempt names may not. */
export const createWebAccess =
  (
    roleOfSession: RoleOfSession,
    agents: Pick<AgentStepExecution, 'archetypeWebAccess'>,
  ): SessionWebAccess =>
  async (session) => {
    const role = await roleOfSession(session);

    return role === undefined ? session.origin !== 'workflow' : agents.archetypeWebAccess(role);
  };
