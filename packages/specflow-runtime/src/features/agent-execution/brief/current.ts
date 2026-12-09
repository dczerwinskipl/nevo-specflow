import { readFile } from 'node:fs/promises';

import {
  WorkflowError,
  type AgentAttemptDependencies,
  type WorkflowSubject,
} from '@nevo/specflow-engine';
import { parse } from 'yaml';

import { parseSessionsFeatureConfig } from '../../sessions';
import { renderCurrentAgentBrief } from '../step-execution/engine-port';

/** The first line of `workflow brief` when the Task context changed since the Turn started. */
export const CONTEXT_CHANGED_LINE =
  'Task context changed since this Turn started; sections below reflect the current files.';

/**
 * `nevo-specflow workflow brief`: the full brief of the current Turn of the subject's active agent
 * attempt, every section, exactly as the Runtime renders it for a Turn briefed again, from the step
 * context now (a Task context that changed since the Turn started is said on the first line). It
 * names the repository's instructions for agents the project configures (`sessions.agentInstructions`
 * in the project config), as the Runtime's brief does. Read-only; no model call.
 */
export async function readCurrentAgentBrief(input: {
  readonly attempts: AgentAttemptDependencies;
  readonly subject: WorkflowSubject;
  /** The Project Home's project config file (`engine.context.project.projectConfigPath`). */
  readonly projectConfigPath: string;
}): Promise<string> {
  const { agentInstructions } = parseSessionsFeatureConfig({
    project: sessionsOf(await projectConfig(input.projectConfigPath)),
  });
  const { brief, contextChanged } = await renderCurrentAgentBrief(
    input.attempts,
    input.subject,
    agentInstructions,
  );

  return contextChanged ? `${CONTEXT_CHANGED_LINE}\n\n${brief.text}` : brief.text;
}

async function projectConfig(path: string): Promise<unknown> {
  let text: string;
  try {
    text = await readFile(path, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      throw new WorkflowError(
        'WORKFLOW_NOT_CONFIGURED',
        `The project config ${path} is missing, so the brief cannot name the repository's instructions for agents; restore it from Git.`,
      );
    }

    throw error;
  }

  return parse(text);
}

const sessionsOf = (document: unknown): unknown =>
  typeof document === 'object' && document !== null && 'sessions' in document
    ? document.sessions
    : undefined;
