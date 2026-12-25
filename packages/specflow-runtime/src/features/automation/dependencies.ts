import type { AgentStepExecution } from '../agent-execution';
import type { RequestAuthorization } from '../auth';
import type { judgeRefusal } from './start';
import type { AutomationStore } from './store';
import type { AutomationViews } from './view';

/** The one way an agent starts, with its check. The composition supplies agent step execution. */
export interface AutomationAgents extends Pick<
  AgentStepExecution,
  'check' | 'startAgentStepExecution' | 'turnAdmitted' | 'turnActivity' | 'startedBy'
> {
  /** A refusal in the workflow vocabulary; `undefined` for an unexpected failure. */
  refusal(error: unknown): Parameters<typeof judgeRefusal>[0];
}

export interface AutomationLoopDependencies {
  readonly store: AutomationStore;
  readonly views: AutomationViews;
  readonly agents: AutomationAgents;
  readonly projectId?: () => string | undefined;
  /** The current rights of the person automation starts agents for. */
  readonly authorizePrincipal: (principal: string) => RequestAuthorization | undefined;
  /** Tells cheaply whether the checkout's commit or uncommitted paths changed. */
  readonly changesDigest: (specId: string) => Promise<string | undefined>;
  /**
   * Has the providers read again; never awaited. A start asks its provider itself, but none is made on
   * one that is known not to be ready, and nobody may have a page open that reads them.
   */
  readonly recheckProviders?: () => void;
  readonly onFailure: (specId: string, error: unknown) => void;
  readonly now?: () => Date;
  /** Test seam: how long after a look that found a hold it looks again. */
  readonly lookAgainAfterMs?: number;
}
