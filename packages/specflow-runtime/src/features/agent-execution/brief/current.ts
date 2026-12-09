import { readFile } from 'node:fs/promises';

import type { AgentAttemptDependencies, WorkflowSubject } from '@nevo/specflow-engine';
import { parse } from 'yaml';

import { parseSessionsFeatureConfig } from '../../sessions';
import { renderCurrentAgentBrief } from '../step-execution/engine-port';

/**
 * `nevo-specflow workflow brief`: the full brief of the current Turn of the subject's active agent
 * attempt, every section, exactly as the Runtime renders it for a Turn briefed again. It names the
 * repository's instructions for agents the project configures (`sessions.agentInstructions` in the
 * project config), as the Runtime's brief does. Read-only; no model call.
 */
export async function readCurrentAgentBrief(input: {
  readonly attempts: AgentAttemptDependencies;
  readonly subject: WorkflowSubject;
  /** The Project Home's project config file (`engine.context.project.projectConfigPath`). */
  readonly projectConfigPath: string;
}): Promise<string> {
  const document: unknown = parse(await readFile(input.projectConfigPath, 'utf8'));
  const { agentInstructions } = parseSessionsFeatureConfig({
    project:
      typeof document === 'object' && document !== null && 'sessions' in document
        ? document.sessions
        : undefined,
  });

  return (await renderCurrentAgentBrief(input.attempts, input.subject, agentInstructions)).text;
}
