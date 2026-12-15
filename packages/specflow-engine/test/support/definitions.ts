import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { withoutWorkflowGates } from '../../src/definitions/testing-gates';
import { SEED_BREAKDOWN_WORKFLOW } from '../../src/workflow/operations/operations.test-support';

/**
 * The project's installed Breakdown without its drafts gate (#361): a case that finishes the
 * breakdown with a Task list creating its drafts, which that gate refuses, and is about something
 * else. A case about the gate keeps it (or adds it back).
 */
export async function withoutDraftsGate(project: string): Promise<void> {
  const definition = join(project, '.nevo', 'definitions', SEED_BREAKDOWN_WORKFLOW);
  // By id, whatever else the step's exit gates hold (its `notes` gate stays); fails without it.
  await writeFile(
    definition,
    withoutWorkflowGates(await readFile(definition, 'utf8'), ['draft-scopes']),
  );
}
