import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import {
  SEED_BREAKDOWN_WORKFLOW,
  SEED_DRAFTS_GATE,
} from '../../src/workflow/operations/operations.test-support';

/**
 * The project's installed Breakdown without its drafts gate (#361): a case that finishes the
 * breakdown with a Task list creating its drafts, which that gate refuses, and is about something
 * else. A case about the gate keeps it (or adds it back).
 */
export async function withoutDraftsGate(project: string): Promise<void> {
  const definition = join(project, '.nevo', 'definitions', SEED_BREAKDOWN_WORKFLOW);
  const text = await readFile(definition, 'utf8');
  if (!text.includes(SEED_DRAFTS_GATE)) {
    throw new Error('The installed Breakdown does not declare the drafts gate.');
  }

  await writeFile(definition, text.replace(SEED_DRAFTS_GATE, ''));
}
